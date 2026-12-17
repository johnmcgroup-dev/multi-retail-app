// What the screens call instead of reaching into a browser database: requests to the server.
let token = null;
async function call(method, path, body) {
  const res = await fetch(path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json();
  if (!res.ok) { const err = new Error(json.error || 'Request failed'); err.code = json.code; err.status = res.status; throw err; }
  return json;
}
export const api = {
  login: async (email, password) => { token = (await call('POST', '/api/login', { email, password })).token; },
  lowStock: () => call('GET', '/api/low-stock'),
};
