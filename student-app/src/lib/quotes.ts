import type { WinKind } from "@/src/lib/win";

type Theme = "perseverance" | "discipline" | "learning";
type Quote = { t: string; a?: string; k: Theme };

/** Short, kind words shown after a win. Themed so a finished assignment hears about learning, a streak about discipline. */
const QUOTES: Quote[] = [
  // perseverance
  { k: "perseverance", t: "It always seems impossible until it is done.", a: "Nelson Mandela" },
  { k: "perseverance", t: "It does not matter how slowly you go, as long as you do not stop.", a: "Confucius" },
  { k: "perseverance", t: "Small steps, taken daily, build big things." },
  { k: "perseverance", t: "You did not come this far to only come this far." },
  { k: "perseverance", t: "Hard days are part of the road, not the end of it." },
  { k: "perseverance", t: "Fall seven times, stand up eight." },
  { k: "perseverance", t: "Progress is progress, however small." },
  { k: "perseverance", t: "The finish line belongs to those who keep walking." },
  { k: "perseverance", t: "Every expert was once a beginner who refused to quit." },
  { k: "perseverance", t: "Tough times pass. Tough students stay." },
  { k: "perseverance", t: "Slow is fine. Stopped is the only mistake." },
  { k: "perseverance", t: "One more try is how most wins begin." },
  { k: "perseverance", t: "Dreams are built one finished thing at a time." },
  { k: "perseverance", t: "The bamboo that bends in the storm is the one still standing." },
  { k: "perseverance", t: "Your effort today is a gift to your future self." },
  { k: "perseverance", t: "Keep going. Someone is proud of you already." },
  { k: "perseverance", t: "Courage is just effort that did not give up." },
  { k: "perseverance", t: "Be proud. You showed up when it was hard." },
  { k: "perseverance", t: "A river cuts through rock by staying with it." },
  { k: "perseverance", t: "Win the day, then do it again tomorrow." },
  // discipline
  { k: "discipline", t: "Discipline is choosing what you want most over what you want now." },
  { k: "discipline", t: "Done is better than perfect, and better than later." },
  { k: "discipline", t: "Consistency beats intensity." },
  { k: "discipline", t: "Little habits, repeated, make big results." },
  { k: "discipline", t: "Do the work when you do not feel like it. That is the real win." },
  { k: "discipline", t: "Your future is made of what you do today." },
  { k: "discipline", t: "Start where you are. Use what you have. Finish what you start." },
  { k: "discipline", t: "Show up first, motivation will catch up." },
  { k: "discipline", t: "A checked box is a promise kept to yourself." },
  { k: "discipline", t: "Focus is a muscle. You just trained it." },
  { k: "discipline", t: "Plan the day, then let the plan carry you." },
  { k: "discipline", t: "Keep your word to yourself and the rest gets easier." },
  { k: "discipline", t: "Great students are built on ordinary good days." },
  { k: "discipline", t: "Today's discipline is tomorrow's freedom." },
  { k: "discipline", t: "Quiet, steady work wins loud results." },
  { k: "discipline", t: "Another day, another promise kept." },
  { k: "discipline", t: "Routine is the friend that never lets you down." },
  { k: "discipline", t: "You do not rise to your goals, you rise to your habits." },
  { k: "discipline", t: "Keep the streak alive. It is keeping you alive too." },
  { k: "discipline", t: "Finish what is in front of you. The next thing will wait." },
  // learning
  { k: "learning", t: "An investment in knowledge pays the best interest.", a: "Benjamin Franklin" },
  { k: "learning", t: "What you learn today, nobody can take away." },
  { k: "learning", t: "Every question you answered made you sharper." },
  { k: "learning", t: "Curiosity is a superpower. Keep feeding it." },
  { k: "learning", t: "Mistakes are just lessons in disguise." },
  { k: "learning", t: "You are a little wiser than you were this morning." },
  { k: "learning", t: "Knowledge grows when you share it." },
  { k: "learning", t: "Learning never exhausts the mind." },
  { k: "learning", t: "Understanding something new feels good. You earned that." },
  { k: "learning", t: "Brains are built by practice, so keep practising." },
  { k: "learning", t: "Ask, try, learn, repeat." },
  { k: "learning", t: "Your degree is made of days like this." },
  { k: "learning", t: "The more you learn, the more you can give." },
  { k: "learning", t: "Wrong answers are steps toward the right one." },
  { k: "learning", t: "Study today, shine tomorrow." },
  { k: "learning", t: "A curious student is a hard one to stop." },
  { k: "learning", t: "Every page you read is a door you opened." },
  { k: "learning", t: "Think it through, finish it well, remember it longer." },
  { k: "learning", t: "Today you added one more thing to what you know." },
  { k: "learning", t: "Wisdom is just practice with patience." },
];

const THEMES: Record<WinKind, Theme[]> = {
  task: ["discipline", "perseverance"],
  assignment: ["learning", "discipline"],
  goal: ["perseverance", "discipline"],
  quiz: ["learning"],
  streak: ["discipline", "perseverance"],
  other: ["perseverance", "discipline", "learning"],
};

const last: Record<string, number> = {};

/** A quote for this kind of win, never the same one twice in a row. */
export function pickQuote(kind: WinKind): { text: string; author?: string } {
  const themes = THEMES[kind] ?? THEMES.other;
  const pool = QUOTES.map((q, i) => ({ q, i })).filter(({ q }) => themes.includes(q.k));
  const key = themes.join(",");
  const options = pool.filter(({ i }) => i !== last[key]);
  const choice = options[Math.floor(Math.random() * options.length)] ?? pool[0];
  last[key] = choice.i;
  return { text: choice.q.t, author: choice.q.a };
}

export const QUOTE_COUNT = QUOTES.length;
