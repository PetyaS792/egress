import { handleAuth } from '../auth-core.mjs';

export default function handler(req, res) {
  return handleAuth('logout', req, res);
}
