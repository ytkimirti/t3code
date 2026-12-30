import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { type ClipPlayer, Speaker } from "./speaker";
import { TalkEngine, type TalkNotice, type TalkPorts } from "./talkEngine";
import { RECORDED } from "./talkVoice";

/** Lets every promise already resolved run its continuations. */
async function settle() {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}
/** Scores a frame by its first sample, so tests write speech as 1 and quiet as 0. */
const scorer = { score: (frame: Float32Array) => frame[0]!, reset: () => {} };

let transcripts: string[];
let sent: { text: string; notes: ReadonlyArray<string> }[];
let said: string[];
let tones: string[];
let endClip: (() => void) | null;
let player: ClipPlayer;
let ports: TalkPorts;
let engine: TalkEngine;
let dictating: boolean;
let jobs: string | null;

beforeEach(() => {
  transcripts = [];
  sent = [];
  said = [];
  tones = [];
  endClip = null;
  dictating = false;
  jobs = null;
  player = {
    play: (url) => {
      said.push(url);
      return new Promise<void>((resolve) => (endClip = resolve));
    },
    pause: vi.fn(),
    resume: vi.fn(),
    stop: () => endClip?.(),
    setRate: vi.fn(),
  };
  ports = {
    speaker: new Speaker(
      {
        player,
        synthesize: async (text) => text,
        release: () => {},
        onChange: () => {},
        onError: () => {},
      },
      3,
    ),
    transcribe: vi.fn(async () => transcripts.shift() ?? ""),
    tone: (tone) => tones.push(tone),
    send: vi.fn(async (text, notes) => {
      sent.push({ text, notes });
    }),
    cancelTurn: vi.fn(async () => {}),
    newConversation: vi.fn(),
    jobs: () => jobs,
    dropReplies: vi.fn(),
    saveRate: vi.fn(),
    dictating: () => dictating,
    end: vi.fn(),
    onChange: () => {},
  };
  engine = new TalkEngine(scorer, ports);
});

/** Plays `ms` of speech or quiet into the microphone in 100 ms chunks, as the worklet does. */
async function audio(level: 0 | 1, ms: number) {
  for (let i = 0; i < ms / 100; i++) {
    engine.hear(new Float32Array(1600).fill(level));
    await settle();
  }
}

async function say(text: string, quietMs = 1_500) {
  transcripts.push(text);
  await audio(1, 600);
  await audio(0, quietMs);
}

async function speak(text: string) {
  engine.reply(text, "m1");
  await settle();
}

describe("taking turns", () => {
  it("sends what was said after a pause", async () => {
    await say("Open the pull request.");
    expect(sent).toEqual([{ text: "Open the pull request.", notes: [] }]);
    expect(tones).toEqual(["sent"]);
    expect(engine.status).toBe("working");
  });

  it("waits longer when the sentence is unfinished", async () => {
    await say("Open the pull request and", 2_000);
    expect(sent).toEqual([]);
    await audio(0, 800);
    expect(sent.map(({ text }) => text)).toEqual(["Open the pull request and"]);
  });

  it("throws away a transcript when the user goes on, and sends the whole", async () => {
    await say("Open the.", 900);
    expect(ports.transcribe).toHaveBeenCalledOnce();
    await say("Open the pull request.");
    expect(sent.map(({ text }) => text)).toEqual(["Open the pull request."]);
  });

  it("joins the pieces of a long message", async () => {
    transcripts.push("First part.");
    await audio(1, 13_000);
    await audio(0, 900);
    await say("Second part.");
    expect(sent.map(({ text }) => text)).toEqual(["First part. Second part."]);
  });

  it("ignores noise without words", async () => {
    await say(" . ");
    expect(sent).toEqual([]);
    expect(engine.status).toBe("listening");
  });

  it("leaves the microphone to dictation", async () => {
    dictating = true;
    await say("This goes to the composer.");
    expect(ports.transcribe).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });
});

describe("interrupting the voice", () => {
  it("pauses at once and drops the rest when the user says something", async () => {
    await speak("The build failed. I can fix it now.");
    transcripts.push("Yes, fix it.");
    await audio(1, 300);
    expect(player.pause).toHaveBeenCalled();
    await audio(1, 300);
    await audio(0, 1_500);
    expect(sent.map(({ text }) => text)).toEqual(["Yes, fix it."]);
    expect(ports.dropReplies).toHaveBeenCalledOnce();
    expect(said).toEqual(["The build failed."]);
  });

  it("goes on after a cough", async () => {
    await speak("The build failed. I can fix it now.");
    await say("");
    expect(player.resume).toHaveBeenCalled();
    endClip?.();
    await settle();
    expect(said).toEqual(["The build failed.", "I can fix it now."]);
    expect(ports.dropReplies).not.toHaveBeenCalled();
  });

  it("goes on when it hears itself", async () => {
    await speak("The build failed on the last commit you pushed.");
    await say("the build failed on the last commit");
    expect(sent).toEqual([]);
    expect(player.resume).toHaveBeenCalled();
  });

  it("stops talking on a command without sending it or stopping the work", async () => {
    engine.setWorking(true);
    await speak("The build failed. I can fix it now.");
    await say("Stop.");
    expect(engine.status).toBe("working");
    expect(sent).toEqual([]);
    expect(ports.cancelTurn).not.toHaveBeenCalled();
  });

  it("does not answer its own failure message, which the user can still interrupt", async () => {
    const { text, url } = RECORDED.failed;
    ports.speaker.sayRecorded(text, url);
    await say(text);
    expect(sent).toEqual([]);
    expect(player.resume).toHaveBeenCalled();
    await say("Open the pull request.");
    expect(sent.map((message) => message.text)).toEqual(["Open the pull request."]);
    expect(ports.speaker.busy).toBe(false);
  });
});

describe("commands", () => {
  it("stops the running turn when nothing is being said", async () => {
    engine.setWorking(true);
    await say("Stop.");
    expect(ports.cancelTurn).toHaveBeenCalledOnce();
  });

  it("sleeps through talk until woken", async () => {
    await say("Go to sleep.");
    expect(engine.status).toBe("asleep");
    await say("This is a private call.");
    expect(sent).toEqual([]);
    await say("Wake up.");
    expect(engine.status).toBe("listening");
    await say("Hello there.");
    expect(sent.map(({ text }) => text)).toEqual(["Hello there."]);
  });

  it("changes and remembers the speed", async () => {
    await say("Slower.");
    expect(ports.saveRate).toHaveBeenCalledWith(2.5);
    expect(said).toEqual(["Speed 2.5."]);
  });

  it("changes the speed and says the last answer again", async () => {
    await speak("The build passed.");
    endClip?.();
    await settle();
    await say("Slower, and, say it again.");
    expect(ports.saveRate).toHaveBeenCalledWith(2.5);
    expect(said).toEqual(["The build passed.", "The build passed."]);
    expect(sent).toEqual([]);
  });

  it("sends a word that means nothing as a command right now", async () => {
    await say("Next.");
    expect(sent.map(({ text }) => text)).toEqual(["Next."]);
  });

  it("keeps a message that failed to send and tries it again", async () => {
    vi.mocked(ports.send).mockRejectedValueOnce(new Error("offline"));
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    await say("Merge it.");
    expect(said).toEqual(["That did not go through."]);
    endClip?.();
    await settle();
    endClip?.();
    await settle();
    await say("Try again.");
    expect(sent).toEqual([{ text: "Merge it.", notes: [] }]);
  });
});

const result = (i: number): TalkNotice => ({
  title: `Task ${i}`,
  text: `Task ${i} is done.\nLong detail.`,
  note: `task ${i}`,
});
const permission = (title: string, decide = vi.fn(async () => {}), waiting = () => true) => ({
  title,
  text: `${title} needs approval.`,
  note: title,
  decide,
  waiting,
});
/** Lets what is being said end. */
async function finishSpeech() {
  while (ports.speaker.busy) {
    endClip?.();
    await settle();
  }
}

describe("several jobs at once", () => {
  it("news waits for the answer to what was just said, but not forever", async () => {
    await say("How does the cache work?");
    engine.announce(result(1));
    await audio(0, 5_000);
    engine.reply("Let me look.", "m1");
    await settle();
    await finishSpeech();
    await audio(0, 5_000);
    expect(said).toEqual(["Let me look."]);
    await audio(0, 4_000);
    expect(said.at(-1)).toBe("Task 1 is done.");
  });

  it("news waits after a question, so the next words answer only that", async () => {
    engine.reply("Merge it now, or wait?", "m1");
    await settle();
    engine.announce(result(1));
    await finishSpeech();
    await audio(0, 5_000);
    expect(said).toEqual(["Merge it now, or wait?"]);
    await say("Wait.");
    await say("Merge it now.");
    expect(sent.at(-1)).toEqual({ text: "Merge it now.", notes: [] });
  });

  it("asks for each permission by name, and again for one that was talked over", async () => {
    const first = vi.fn(async () => {});
    const second = vi.fn(async () => {});
    engine.announce(permission("Deploy", first));
    engine.announce(permission("Migration", second));
    await audio(0, 1_100);
    await finishSpeech();
    await audio(0, 5_000);
    expect(said).toEqual(["Deploy needs approval."]);
    await audio(0, 6_000);
    expect(said.at(-1)).toBe("Migration needs approval.");
    await finishSpeech();
    await say("Approve.");
    expect(second).toHaveBeenCalledExactlyOnceWith(true);
    expect(first).not.toHaveBeenCalled();
    expect(said.at(-1)).toBe("Approved: Migration.");
    await finishSpeech();
    await audio(0, 1_100);
    expect(said.at(-1)).toBe("Deploy needs approval.");
    await finishSpeech();
    await say("Deny.");
    expect(first).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("drops a question answered on the screen", async () => {
    let waiting = true;
    const decide = vi.fn(async () => {});
    engine.announce(permission("Deploy", decide, () => waiting));
    await audio(0, 1_100);
    await finishSpeech();
    waiting = false;
    await say("Approve.");
    expect(decide).not.toHaveBeenCalled();
    expect(sent.map(({ text }) => text)).toEqual(["Approve."]);
    engine.announce(permission("Deploy", decide, () => waiting));
    await audio(0, 10_000);
    expect(said).toEqual(["Deploy needs approval."]);
  });

  it("sums up many results and keeps a permission apart", async () => {
    const heard = vi.fn();
    for (let i = 1; i <= 4; i++) engine.announce({ ...result(i), onSaid: heard });
    engine.announce(permission("Deploy"));
    await audio(0, 1_100);
    expect(said).toEqual(["4 updates."]);
    expect(heard).toHaveBeenCalledTimes(4);
    await finishSpeech();
    await audio(0, 1_100);
    expect(said.at(-1)).toBe("Deploy needs approval.");
  });

  it("says how the jobs stand at once, and asks the agent when there are none", async () => {
    await say("What's running?");
    expect(sent.map(({ text }) => text)).toEqual(["What's running?"]);
    engine.setWorking(false);
    jobs = "1 running: Fix login.";
    await say("Status.");
    expect(said).toEqual(["1 running: Fix login."]);
    expect(sent).toHaveLength(1);
  });
});

describe("announcements", () => {
  it("wait for a quiet moment and reach the agent with the next message", async () => {
    engine.announce({
      title: "Fix login",
      text: "Fix login is done.",
      note: '"Fix login" (thread t1) is done',
    });
    transcripts.push("What is new?");
    await audio(1, 600);
    expect(said).toEqual([]);
    await audio(0, 1_500);
    expect(sent[0]!.notes).toEqual([]);
    expect(said).toEqual([]);
    engine.reply("Nothing much.", "m1");
    engine.setWorking(false);
    await settle();
    endClip?.();
    await settle();
    await audio(0, 100);
    said.shift();
    expect(said).toEqual(["Fix login is done."]);
    endClip?.();
    await settle();
    await say("Merge that one.");
    expect(sent[1]).toEqual({
      text: "Merge that one.",
      notes: ['"Fix login" (thread t1) is done'],
    });
  });

  it("are held while asleep and summed up after", async () => {
    await say("Go to sleep.");
    for (let i = 1; i <= 6; i++) engine.announce(result(i));
    await audio(0, 3_000);
    expect(said).toEqual([]);
    engine.wake();
    await audio(0, 100);
    expect(said).toEqual(["6 updates."]);
  });

  it("wait until there is a voice to say them", async () => {
    ports.speaker.off = true;
    engine.announce(permission("Deploy"));
    await audio(0, 3_000);
    expect(said).toEqual([]);
    ports.speaker.off = false;
    await audio(0, 100);
    expect(said).toEqual(["Deploy needs approval."]);
  });

  it("a permission is answered by the user's word, once", async () => {
    const decide = vi.fn(async () => {});
    engine.announce(permission("Deploy", decide));
    await audio(0, 1_100);
    expect(said).toEqual(["Deploy needs approval."]);
    await say("Approve.");
    expect(decide).toHaveBeenCalledExactlyOnceWith(true);
    expect(said.at(-1)).toBe("Approved: Deploy.");
    endClip?.();
    await settle();
    await say("Approve it.");
    expect(sent.map(({ text }) => text)).toEqual(["Approve it."]);
  });

  it("a soft tone says the agent is still working", async () => {
    engine.setWorking(true);
    await audio(0, 21_000);
    expect(tones).toEqual(["working", "working"]);
  });
});
