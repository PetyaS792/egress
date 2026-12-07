import { SYSTEM_PROMPT, TOOL } from './prompt.mjs';

const REQUEST_TIMEOUT_MS = 110_000;
const MAX_LOGGED_ERROR_BODY = 500;
const TOO_COMPLEX_MESSAGE = 'Планът е твърде сложен за автоматично разчитане.';
const INVALID_RESULT_MESSAGE = 'AI не върна резултат за този план.';

function providerError(status, message) {
  return Object.assign(new Error(message), { status });
}

export function getAIConfig(env = process.env) {
  const selectedProvider = env.AI_PROVIDER?.trim().toLowerCase();
  const provider = selectedProvider
    ? selectedProvider === 'gemini' ? 'gemini' : 'anthropic'
    : env.GEMINI_API_KEY && !env.ANTHROPIC_API_KEY ? 'gemini' : 'anthropic';
  const apiKey = provider === 'gemini' ? env.GEMINI_API_KEY : env.ANTHROPIC_API_KEY;
  const model = provider === 'gemini'
    ? env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite'
    : env.ANTHROPIC_MODEL?.trim() || 'claude-sonnet-5-5';

  return { provider, apiKey, model };
}

function publicProviderError(provider, status, details) {
  if (provider === 'gemini') {
    if (status === 401 || status === 403 || (status === 400 && /API key/i.test(details))) {
      return 'AI услугата не е настроена правилно (ключ).';
    }
    if (status === 429 || status === 503) {
      return 'AI услугата е претоварена или безплатната квота е изчерпана, опитай след малко.';
    }
    if (status === 404) return 'Gemini моделът не е наличен за този API ключ. Провери стойността на GEMINI_MODEL.';
    return 'AI услугата върна грешка.';
  }

  if (status === 401 || status === 403) return 'AI услугата не е настроена правилно (ключ).';
  if (status === 429 || status === 529) return 'AI услугата е претоварена, опитай след малко.';
  return 'AI услугата върна грешка.';
}

async function requestJson(provider, apiKey, url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    console.error(`${provider} request failed:`, error instanceof Error ? error.name : 'UnknownError');
    throw providerError(
      timedOut ? 504 : 502,
      timedOut ? 'AI отне твърде дълго - опитай пак.' : 'AI услугата временно не е достъпна.',
    );
  }

  if (!response.ok) {
    let details = '';
    try {
      details = (await response.text()).slice(0, MAX_LOGGED_ERROR_BODY);
    } catch (error) {
      details = `Unable to read provider error body (${error instanceof Error ? error.name : 'UnknownError'})`;
    }
    const safeDetails = apiKey ? details.split(apiKey).join('[REDACTED]') : details;
    console.error(`${provider} API error (${response.status}):`, safeDetails);
    throw providerError(502, publicProviderError(provider, response.status, details));
  }

  try {
    return await response.json();
  } catch (error) {
    console.error(`${provider} returned invalid JSON:`, error instanceof Error ? error.name : 'UnknownError');
    throw providerError(502, 'AI услугата върна невалиден отговор.');
  }
}

async function analyzeGemini({ apiKey, model, mime, b64, floor }) {
  const system = SYSTEM_PROMPT.replace(
    'Always call submit_floor_plan exactly once.',
    'Answer with ONE JSON object only - no markdown, no commentary - that follows this JSON Schema exactly:\n' +
      JSON.stringify(TOOL.input_schema),
  );
  const data = await requestJson(
    'Gemini',
    apiKey,
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{
          role: 'user',
          parts: [
            { inlineData: { mimeType: mime, data: b64 } },
            { text: `This is the plan of floor index ${floor} (0 = ground floor). Extract the geometry of that floor and return the JSON object.` },
          ],
        }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.2,
          maxOutputTokens: 16000,
          thinkingConfig: { thinkingLevel: process.env.GEMINI_THINKING_LEVEL || 'low' },
        },
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );

  const candidate = data.candidates?.[0];
  if (String(candidate?.finishReason || '').toUpperCase() === 'MAX_TOKENS') {
    throw providerError(422, TOO_COMPLEX_MESSAGE);
  }

  const text = (candidate?.content?.parts || [])
    .filter((part) => !part.thought)
    .map((part) => part.text || '')
    .join('')
    .trim();

  let plan;
  try {
    plan = JSON.parse(text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  } catch (error) {
    console.error('Gemini returned an incomplete or invalid plan:', error instanceof Error ? error.name : 'UnknownError');
    throw providerError(502, INVALID_RESULT_MESSAGE);
  }

  return { plan, model: data.modelVersion || model };
}

async function analyzeAnthropic({ apiKey, model, mime, b64, floor }) {
  const data = await requestJson(
    'Anthropic',
    apiKey,
    'https://api.anthropic.com/v1/messages',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 10000,
        system: SYSTEM_PROMPT,
        tools: [TOOL],
        tool_choice: { type: 'tool', name: TOOL.name },
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: mime, data: b64 } },
            { type: 'text', text: `This is the plan of floor index ${floor} (0 = ground floor). Extract the geometry of that floor and call submit_floor_plan.` },
          ],
        }],
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );

  if (String(data.stop_reason || '').toLowerCase() === 'max_tokens') {
    throw providerError(422, TOO_COMPLEX_MESSAGE);
  }

  const toolCall = (data.content || []).find((block) => block.type === 'tool_use' && block.name === TOOL.name);
  if (!toolCall) {
    console.error('Anthropic returned no floor-plan tool result.');
    throw providerError(502, INVALID_RESULT_MESSAGE);
  }

  return { plan: toolCall.input, model: data.model || model };
}

export function analyzePlanWithAI(request) {
  if (request.provider === 'gemini') return analyzeGemini(request);
  return analyzeAnthropic(request);
}
