/** Who hosts the server, as the CLI needs it: the commands know nothing else about it. */
export interface Account {
  readonly id: string;
  readonly name: string;
}

/** What can be chosen about a server, besides its secrets. */
export interface Setup {
  readonly settings: Readonly<Record<string, string>>;
  /** A storage of the same account. */
  readonly bucket: string | null;
}
export const NO_SETUP: Setup = { settings: {}, bucket: null };
/** Among the settings, the ID given when the server was installed: with time, its name could be of something else. */
export const SERVER_ID = 'SERVER_ID';

export interface Deployment {
  readonly name: string;
  /** The folder of the version, with the server and the web app. */
  readonly folder: string;
  readonly version: string;
  /** Those not listed stay as they are. */
  readonly secrets: Readonly<Record<string, string>>;
  readonly setup: Setup;
}

/** What the CLI asks permission for: only what it needs. */
export type Right = 'servers' | 'domains';

export interface Cloud {
  /** Where to create an account. */
  readonly signUpPage: string;
  /** Where to turn on its storage, and its prices. */
  readonly bucketPage: (account: Account) => string;
  isSignedIn(right?: Right): Promise<boolean>;
  signIn(right?: Right): Promise<void>;
  signOut(): Promise<void>;
  accounts(): Promise<readonly Account[]>;
  /** The free name of the account, which all its servers share. Null if there is none yet. */
  ownName(account: Account): Promise<string | null>;
  /** False if somebody else has it. */
  takeName(account: Account, name: string): Promise<boolean>;
  addressOf(ownName: string, server: string): string;
  /** What is there with that name, which could also be something else. Null if there is nothing. */
  find(account: Account, name: string): Promise<Setup | null>;
  deploy(account: Account, deployment: Deployment): Promise<void>;
  setSecret(account: Account, server: string, name: string, value: string): Promise<void>;
  deleteSecret(account: Account, server: string, name: string): Promise<void>;
  remove(account: Account, name: string): Promise<void>;
  /** The domain must be in the same account. It fails if it is used for anything else. */
  addDomain(account: Account, server: string, domain: string): Promise<void>;
  /** Where to have every page of a domain sent to HTTPS. */
  readonly httpsPage: (account: Account, domain: string) => string;
  /** It does nothing if it is there already: its name must be one that nobody else would use. */
  createBucket(account: Account, name: string): Promise<void>;
}

/** How much can be written each day for free. */
export const DAILY_ROWS = 100_000;
