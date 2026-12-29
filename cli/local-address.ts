const HERE = ['127.0.0.1', 'localhost', 'host.docker.internal'];

/** A variable that the tests use to talk with stand-ins on this computer. Any other address would receive the keys of the person. */
export function localAddress(name: string): string | null {
  const value = process.env[name];
  return value && URL.canParse(value) && HERE.includes(new URL(value).hostname) ? value : null;
}
