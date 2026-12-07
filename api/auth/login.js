import { handleAuth } from '../auth-core.mjs';

export default function handler(req, res) {
  return handleAuth('login', req, res);
}
