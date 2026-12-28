import * as v from 'valibot';
import { browser } from 'wxt/browser';
import { listServers } from '../storage/servers';
import { Request } from './messages';
import { Rounds } from './rounds';
import { openAlert, showBadge } from './unread';

const ALARM = 'outbox';
const MINUTES = 5;
/** Chrome stops a service worker that does nothing for 30 seconds, also if it is waiting for a server. */
const AWAKE = 20_000;

const complain = (error: unknown): void => console.warn('[Pocket Kanban]', error);

let working = 0;
let timer: ReturnType<typeof setInterval> | undefined;

async function awake<T>(work: () => Promise<T>): Promise<T> {
  working += 1;
  timer ??= setInterval(() => void browser.runtime.getPlatformInfo().catch(complain), AWAKE);
  try {
    return await work();
  } finally {
    working -= 1;
    if (!working) {
      clearInterval(timer);
      timer = undefined;
    }
  }
}

/** With no server there is nothing to come back for. */
async function schedule(): Promise<boolean> {
  const needed = (await listServers()).length > 0;
  const alarm = await browser.alarms.get(ALARM);
  if (needed && !alarm) await browser.alarms.create(ALARM, { periodInMinutes: MINUTES });
  if (!needed && alarm) await browser.alarms.clear(ALARM);
  return needed;
}

/** Until the user allows the notifications, Chrome does not even have them here. */
function listenToAlerts(): void {
  let listening = false;
  const listen = (): void => {
    if (listening || !browser.notifications) return;
    listening = true;
    browser.notifications.onClicked.addListener((id) => void openAlert(id).catch(complain));
  };
  listen();
  browser.permissions.onAdded.addListener(listen);
}

/** All the listeners are added at once: this is how Chrome knows what to start the service worker for. */
export function startWorker(rounds = new Rounds({ onError: complain })): void {
  const look = (): Promise<void> => awake(async () => {
    if (await schedule()) await rounds.run();
    await showBadge();
  }).catch(complain);
  /** From time to time, also what there is to know. */
  const lookAround = (): Promise<void> => awake(async () => {
    if (await schedule()) await Promise.all([rounds.run(), rounds.check()]);
    await showBadge();
  }).catch(complain);
  browser.runtime.onInstalled.addListener(() => void lookAround());
  browser.runtime.onStartup.addListener(() => void lookAround());
  browser.alarms.onAlarm.addListener(({ name }) => { if (name === ALARM) void lookAround(); });
  listenToAlerts();
  // Only from the extension itself: nothing else can send it messages.
  browser.runtime.onMessage.addListener((message: unknown, _sender: unknown, answer: (answer: { readonly done: boolean }) => void) => {
    const request = v.safeParse(Request, message);
    if (!request.success) return false;
    if (request.output.t === 'look') {
      void look();
      return false;
    }
    const { server, board } = request.output;
    awake(() => rounds.visit(server, board)).then((done) => answer({ done }), (error: unknown) => {
      complain(error);
      answer({ done: false });
    });
    // The answer arrives later.
    return true;
  });
}
