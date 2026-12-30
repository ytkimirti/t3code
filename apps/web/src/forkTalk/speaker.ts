import { speechClips } from "./talkText";

/** Plays one clip at a time. `play` settles when the clip ends or `stop` cuts it. */
export interface ClipPlayer {
  play(url: string, rate: number): Promise<void>;
  pause(): void;
  resume(): void;
  stop(): void;
  setRate(rate: number): void;
}

export interface SpeakerPorts {
  readonly player: ClipPlayer;
  /** Resolves with a URL to play once; `release` frees it. */
  readonly synthesize: (text: string, signal: AbortSignal) => Promise<string>;
  readonly release: (url: string) => void;
  readonly onChange: () => void;
  /** `repeated` when the speech before this failed too, so the user already knows. */
  readonly onError: (error: unknown, repeated: boolean) => void;
}

interface Clip {
  readonly text: string;
  /** Clips said together, which `skip` drops together. */
  readonly group: number;
  audio: Promise<string> | null;
  started: boolean;
  readonly abort: AbortController;
  /** A finished recording, which needs no synthesis. */
  readonly recorded: boolean;
}

/** Clips synthesized ahead of the one playing. The model speaks one at a time, in order. */
const AHEAD = 2;

/** A queue of things to say, spoken in order, that pauses at once and forgets on `stop`. */
export class Speaker {
  private readonly ports: SpeakerPorts;
  private queue: Clip[] = [];
  private groups = 0;
  /** The `part` of the last `say`, whose later parts belong to the same group. */
  private lastPart: string | null = null;
  private running = false;
  private paused = false;
  private resumed: (() => void) | null = null;
  private synthesis: Promise<unknown> = Promise.resolve();
  private heard: string[] = [];
  private lastSaid = "";
  private failing = false;
  /** The voice is not installed yet: what it would say is only kept for `repeat`. */
  off = false;
  rate: number;

  constructor(ports: SpeakerPorts, rate: number) {
    this.ports = ports;
    this.rate = rate;
  }

  /** Something is playing, paused or waiting to play. */
  get busy() {
    return this.queue.length > 0;
  }

  /** The words played last, to recognize them coming back through the microphone. */
  get recentText() {
    return this.heard.join(" ");
  }

  /**
   * `part` names a message said in pieces as it is written: the pieces skip and repeat as one.
   * `repeatable: false` is for remarks not worth hearing again.
   */
  say(markdown: string, options: { readonly repeatable?: boolean; readonly part?: string } = {}) {
    const clips = speechClips(markdown);
    if (clips.length === 0) return;
    const continues = options.part !== undefined && options.part === this.lastPart;
    const group = continues ? this.groups : ++this.groups;
    if (options.repeatable !== false) {
      this.lastSaid = continues ? `${this.lastSaid}${markdown}` : markdown;
      this.lastPart = options.part ?? null;
    }
    if (this.off) return;
    for (const text of clips)
      this.queue.push({
        text,
        group,
        audio: null,
        started: false,
        abort: new AbortController(),
        recorded: false,
      });
    this.play();
  }

  /**
   * Plays a recording of `text`, for when the voice cannot speak. It goes through the same player
   * as the voice, so the microphone's echo cancellation covers it and the user can interrupt it.
   */
  sayRecorded(text: string, url: string) {
    this.queue.push({
      text,
      group: ++this.groups,
      audio: Promise.resolve(url),
      started: false,
      abort: new AbortController(),
      recorded: true,
    });
    this.play();
  }

  private play() {
    this.fill();
    void this.run();
    this.ports.onChange();
  }

  get canRepeat() {
    return this.lastSaid !== "";
  }

  /** Says the last thing again, from its start. */
  repeat() {
    const last = this.lastSaid;
    const part = this.lastPart ?? undefined;
    this.stop();
    this.lastPart = null;
    this.say(last, part === undefined ? {} : { part });
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.ports.player.pause();
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.ports.player.resume();
    this.resumed?.();
    this.resumed = null;
  }

  stop() {
    this.drop(() => true);
  }

  /** Drops the rest of what is being said now and goes on with what is after it. */
  skip() {
    const group = this.queue[0]?.group;
    this.drop((clip) => clip.group === group);
  }

  setRate(rate: number) {
    this.rate = rate;
    this.ports.player.setRate(rate);
  }

  /** Makes what is not playing yet again, because the voice changed. */
  revoice() {
    for (const clip of this.queue) {
      if (clip.started || clip.recorded || !clip.audio) continue;
      clip.audio.then(this.ports.release, () => {});
      clip.audio = null;
    }
    this.fill();
  }

  private drop(matches: (clip: Clip) => boolean) {
    const playing = this.queue[0];
    const dropped = this.queue.filter(matches);
    if (dropped.length === 0) return;
    this.queue = this.queue.filter((clip) => !matches(clip));
    for (const clip of dropped) clip.abort.abort();
    if (playing && matches(playing)) {
      this.ports.player.stop();
      this.resumed?.();
      this.resumed = null;
    }
    this.fill();
    this.ports.onChange();
  }

  private fill() {
    for (const clip of this.queue.slice(0, 1 + AHEAD)) {
      if (clip.audio) continue;
      const audio = this.synthesis.then(async () => {
        clip.abort.signal.throwIfAborted();
        const url = await this.ports.synthesize(clip.text, clip.abort.signal);
        if (clip.abort.signal.aborted) {
          this.ports.release(url);
          clip.abort.signal.throwIfAborted();
        }
        return url;
      });
      clip.audio = audio;
      this.synthesis = audio.catch(() => undefined);
    }
  }

  /** The clip's audio once it may play; `revoice` can replace it until then. */
  private async ready(clip: Clip): Promise<string> {
    for (;;) {
      const audio = clip.audio!;
      const url = await audio.catch((error: unknown) => {
        if (clip.audio === audio) throw error;
        return null;
      });
      while (this.paused && this.queue[0] === clip)
        await new Promise<void>((resolve) => (this.resumed = resolve));
      if (url !== null && clip.audio === audio) return url;
    }
  }

  private async run() {
    if (this.running) return;
    this.running = true;
    for (let clip = this.queue[0]; clip; clip = this.queue[0]) {
      let url: string | null = null;
      try {
        url = await this.ready(clip);
        if (this.queue[0] === clip) {
          clip.started = true;
          this.heard = [...this.heard.slice(-1), clip.text];
          await this.ports.player.play(url, this.rate);
          if (!clip.recorded) this.failing = false;
        }
      } catch (error) {
        if (!clip.abort.signal.aborted) {
          // Silence would look like "nothing to say", so the owner hears about it.
          this.queue = [];
          const repeated = this.failing;
          this.failing = true;
          this.ports.onError(error, repeated);
        }
      } finally {
        if (url !== null && !clip.recorded) this.ports.release(url);
      }
      if (this.queue[0] === clip) this.queue.shift();
      this.fill();
    }
    this.running = false;
    this.ports.onChange();
  }
}
