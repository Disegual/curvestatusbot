export type CurveEventKind = 'incident' | 'maintenance';

export type CurveComponent = {
  name: string;
  status?: string;
};

export type CurveUpdate = {
  id: string;
  status: string;
  body: string;
  createdAt: string;
  displayAt?: string;
};

export type CurveEvent = {
  /** Stable local key, e.g. incident:abc or maintenance:abc. */
  key: string;
  sourceId: string;
  kind: CurveEventKind;
  name: string;
  status: string;
  impact?: string;
  createdAt: string;
  startedAt?: string;
  resolvedAt?: string;
  scheduledFor?: string;
  scheduledUntil?: string;
  shortlink?: string;
  components: CurveComponent[];
  updates: CurveUpdate[];
};

export type IncidentState = {
  postId?: string;
  /** Update IDs already included in the post body. */
  publishedUpdateIds: string[];
  /** True when this event existed in the first successful baseline poll. */
  baseline: boolean;
  /** True when baseline deliberately suppressed a resolved historical event. */
  suppressed: boolean;
  renderedBodyHash?: string;
  waitingForMaintenanceWindow?: boolean;
  postPinned?: boolean;
  postDistinguished?: boolean;
  commentsLocked?: boolean;
  replacementCount?: number;
  lastStatus?: string;
  updatedAt: string;
};

export type KeyValueStore = {
  get(key: string): Promise<string | undefined>;
  set(
    key: string,
    value: string,
    options?: { nx?: boolean; expiration?: Date }
  ): Promise<string>;
  del(key: string): Promise<void>;
};

export type Publisher = {
  createPost(input: {
    title: string;
    text: string;
    flairId?: string;
  }): Promise<{ id: string }>;
  editPost(input: { postId: string; text: string }): Promise<void>;
  /** Return true only when the stored post is known deleted/removed/gone. */
  isPostUnavailable?(postId: string): Promise<boolean>;
  pinPost?(input: { postId: string }): Promise<void>;
  unpinPost?(input: { postId: string }): Promise<void>;
  distinguishPost?(input: { postId: string }): Promise<void>;
  undistinguishPost?(input: { postId: string }): Promise<void>;
  lockPost?(input: { postId: string }): Promise<void>;
  unlockPost?(input: { postId: string }): Promise<void>;
};

export type SyncSettings = {
  includeScheduledMaintenances: boolean;
  /** Automatic legacy flair template, resolved by the server layer. */
  postFlairId?: string;
  pinPosts?: boolean;
  distinguishPosts?: boolean;
  lockResolvedPosts?: boolean;
};

export type SyncResult = {
  baseline: boolean;
  fetched: number;
  postsCreated: number;
  postsUpdated: number;
  suppressed: number;
  skippedLocked: boolean;
  errors: string[];
};
