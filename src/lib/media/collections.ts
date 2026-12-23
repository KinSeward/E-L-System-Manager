// Port of esmBot src/utils/collections.ts (esmBot is MIT licensed, see THIRD_PARTY_NOTICES.md).

/** A media input found for a command. result: it is the output of the user's previous command. */
export interface MediaMeta {
  path: string;
  spoiler: boolean;
  result?: boolean;
}

/** A media command that found no image, kept so "Select Image" can offer to run it again. */
export interface PendingCommand {
  cmdName: string;
  rerun(): Promise<void>;
}

/** A Map whose entries delete themselves `time` ms after they were last set. */
class TimedMap<K, V> extends Map<K, V> {
  time: number;
  private timeouts: Map<K, ReturnType<typeof setTimeout>> = new Map();

  constructor(time: number) {
    super();
    this.time = time;
  }

  set(key: K, value: V) {
    super.set(key, value);
    const oldHandle = this.timeouts?.get(key);
    if (oldHandle) clearTimeout(oldHandle);

    const handle = setTimeout(() => {
      this.delete(key);
    }, this.time);
    this.timeouts?.set(key, handle);
    return this;
  }

  delete(key: K) {
    const out = super.delete(key);
    const handle = this.timeouts?.get(key);
    if (handle) {
      clearTimeout(handle);
      this.timeouts.delete(key);
    }
    return out;
  }
}

export const runningCommands = new TimedMap<string, Date>(5000);
export const selectedImages = new TimedMap<string, MediaMeta>(180000);
export const pendingCommands = new TimedMap<string, PendingCommand>(120000);
