/**
 * The push services of the browsers: Chrome and those made from it, Firefox, Safari, Edge. The address comes from the
 * browser of a person, and the server will send requests there: it must not be any other one.
 */
const HOSTS = [/^fcm\.googleapis\.com$/, /^([\w-]+\.)*push\.services\.mozilla\.com$/, /^([\w-]+\.)+push\.apple\.com$/, /^([\w-]+\.)+notify\.windows\.com$/];

export function isPushService(address: string): boolean {
  const url = URL.parse(address);
  return url !== null && url.protocol === 'https:' && !url.port && !url.username && !url.password && HOSTS.some((host) => host.test(url.hostname));
}
