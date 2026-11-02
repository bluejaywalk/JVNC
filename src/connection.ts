// Parses what the user typed into a host and port.
// Accepts "host", "host:port", "host::port" and the VNC display form
// "host:1" (display numbers below 100 mean port 5900 + n).
export function parseTarget(hostInput: string, portInput: string | number): { host: string; port: number } {
  let host = hostInput.trim();
  let port = Number(portInput) || 5900;

  // Bracketed IPv6, e.g. [fe80::1]:5901
  const v6 = host.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (v6) {
    return { host: v6[1], port: v6[2] ? Number(v6[2]) : port };
  }

  const dbl = host.match(/^([^:]+)::(\d+)$/);
  if (dbl) return { host: dbl[1], port: Number(dbl[2]) };

  const single = host.match(/^([^:]+):(\d+)$/);
  if (single) {
    const n = Number(single[2]);
    host = single[1];
    port = n < 100 ? 5900 + n : n;
  }
  return { host, port };
}
