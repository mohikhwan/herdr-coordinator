// The line under the clock: a saying picked at random, another one every hour. Each is short enough for one line;
// in a narrow sidebar only those that fit take part. Sayings and plain lines, so nobody is quoted wrongly.
const QUOTES = [
  ["Pelan asal selesai.", "Slow, but finished."],
  ["Satu langkah dulu.", "One step first."],
  ["Mulai saja dulu.", "Just start."],
  ["Fokus, lalu istirahat.", "Focus, then rest."],
  ["Hari ini cukup baik.", "Today is good enough."],
  ["Alah bisa karena biasa.", "Practice makes perfect."],
  ["Sedikit demi sedikit, jadi bukit.", "Little by little becomes a lot."],
  ["Di mana ada kemauan, ada jalan.", "Where there's a will, there's a way."],
  ["Air beriak tanda tak dalam.", "Still waters run deep."],
  ["Biar lambat asal selamat.", "Slow and steady wins the race."],
  ["Tak ada gading yang tak retak.", "Nothing is perfect."],
  ["Sambil menyelam minum air.", "Two birds with one stone."],
  ["Hemat pangkal kaya.", "A penny saved is a penny earned."],
  ["Rajin pangkal pandai.", "Diligence breeds skill."],
  ["Selesai lebih baik dari sempurna.", "Done is better than perfect."],
  ["Yang rumit, pecah jadi kecil.", "Break big things into small ones."],
  ["Kerja tenang, hasil terang.", "Calm work, clear results."],
  ["Istirahat juga bagian kerja.", "Rest is part of the work."],
  ["Jangan lupa minum air.", "Remember to drink water."],
  ["Besok selalu ada kesempatan.", "Tomorrow is another chance."],
  ["Sederhana itu tidak mudah.", "Simple is not easy."],
  ["Kerjakan yang penting dulu.", "First things first."],
];

let now = { hour: -1, at: -1 };
export function quote(lang, room, ms = Date.now()) {
  const say = lang === "en" ? 1 : 0, hour = Math.floor(ms / 3600000), fits = (i) => QUOTES[i]?.[say].length <= room;
  if (now.hour !== hour || !fits(now.at)) {
    const all = QUOTES.map((_, i) => i), can = all.filter((i) => fits(i) && i !== now.at);
    const short = all.reduce((a, b) => (QUOTES[b][say].length < QUOTES[a][say].length ? b : a));
    now = { hour, at: can.length ? can[Math.floor(Math.random() * can.length)] : short };
  }
  return QUOTES[now.at][say];
}
