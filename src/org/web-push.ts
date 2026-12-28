import type { OrgApi } from './api';

/**
 * The system notifications of the web app (F2-284). The browser gets a push without any content, from the company that
 * makes it: what there is to say is asked to the server by `push.js`, with the session of the person.
 */
export type PushState = 'on' | 'off' | 'denied' | 'impossible';
type PushApi = Pick<OrgApi, 'pushKey' | 'setPush' | 'dropPush'>;

/** Built on its own, next to the page. */
const WORKER = '/push.js';
/** Of the notification: there is never more than one. */
export const PUSH_TAG = 'notices';

const isPossible = (): boolean => 'serviceWorker' in navigator && 'PushManager' in globalThis && typeof Notification !== 'undefined';

const bytesOf = (key: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (character) => character.charCodeAt(0));
const isSameKey = (a: ArrayBuffer | null, b: Uint8Array): boolean => a !== null && new Uint8Array(a).join() === b.join();

const registered = async (): Promise<ServiceWorkerRegistration | undefined> => (isPossible() ? navigator.serviceWorker.getRegistration('/') : undefined);
const subscribed = async (): Promise<PushSubscription | null> => await (await registered())?.pushManager.getSubscription() ?? null;

export async function pushState(): Promise<PushState> {
  if (!isPossible()) return 'impossible';
  if (Notification.permission === 'denied') return 'denied';
  return Notification.permission === 'granted' && await subscribed() ? 'on' : 'off';
}

/** Waits until it runs: before, it cannot subscribe. */
async function register(language: string): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register(`${WORKER}?lang=${language}`);
  return navigator.serviceWorker.ready;
}

async function subscribe(api: PushApi, language: string): Promise<PushState> {
  const [registration, key] = await Promise.all([register(language), api.pushKey().then(bytesOf)]);
  const { pushManager } = registration;
  const known = await pushManager.getSubscription();
  // The server has been installed again.
  if (known && !isSameKey(known.options.applicationServerKey, key)) await known.unsubscribe();
  let subscription: PushSubscription;
  try {
    subscription = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  } catch (error) {
    // Some browsers have all of this, but nobody who delivers the messages.
    console.warn('[Pocket Kanban]', error);
    return 'impossible';
  }
  await api.setPush(subscription.endpoint);
  return 'on';
}

/** To be called directly in a click: otherwise the browser may not ask. */
export async function turnPushOn(api: PushApi, language: string): Promise<PushState> {
  if (!isPossible()) return 'impossible';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  try {
    return await subscribe(api, language);
  } catch (error) {
    await forgetPush();
    throw error;
  }
}

/** The address may have changed, and the session too: the server wants to know which ones are good now. */
export async function renewPush(api: PushApi, language: string): Promise<void> {
  if (await pushState() === 'on') await subscribe(api, language);
}

/** Nothing arrives here any more, also without the server. What was shown is not for who comes next. */
export async function forgetPush(): Promise<void> {
  await clearPush();
  await (await subscribed())?.unsubscribe();
  await (await registered())?.unregister();
}

export async function turnPushOff(api: PushApi): Promise<PushState> {
  await forgetPush();
  await api.dropPush();
  return pushState();
}

/** Everything has been read. */
export async function clearPush(): Promise<void> {
  for (const shown of await (await registered())?.getNotifications({ tag: PUSH_TAG }) ?? []) shown.close();
}
