import { expect, it } from "vite-plus/test";
import { makeSpeechTextCorrector } from "./customWords.ts";

it("fixes near misses without rewriting ordinary words", () => {
  const correct = makeSpeechTextCorrector(["Upstash", "Cascode", "Context7", "Vercel"]);
  expect(correct("Deploy up stash on Versel.")).toBe("Deploy Upstash on Vercel.");
  const ordinary = "The upstream branch cached the context.";
  expect(correct(ordinary)).toBe(ordinary);
});
