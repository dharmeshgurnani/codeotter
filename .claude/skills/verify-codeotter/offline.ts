// Preloaded into the app under test: refuses every fetch that leaves this machine.
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "127.0.0.1") return real(input, init);
  console.error(`[offline] refused ${url.origin}${url.pathname}`);
  throw new TypeError(`Verification runs are offline: ${url.origin}`);
};
