/**
 * OW Guessr — backend (Cloudflare Worker + D1)
 *
 * This Worker is now the ONLY place the puzzle answers live. The game
 * client never receives a future (or even today's) answer directly — it
 * only gets back correct/incorrect per field, and the real answer is only
 * revealed once a puzzle is actually finished. This closes the "read the
 * page source to see every future day's answer" issue, since there's
 * simply nothing answer-bearing in the client bundle to read anymore.
 *
 * Endpoints:
 *   GET  /api/puzzle?tz=<IANA tz>&day=<N optional>
 *        Metadata only (day, difficulty, image, revealImage, isArchive) —
 *        no answer fields. Omit `day` to get "today" for that timezone.
 *        Requesting a day that hasn't unlocked yet returns 403.
 *
 *   GET  /api/days?tz=<IANA tz>
 *        Metadata for every day that HAS unlocked (for the archive list).
 *
 *   POST /api/guess   { day, tz, team1, team2, year, tournament }
 *        Checks a guess against the real answer server-side and returns
 *        only booleans per field — never the answer itself. Rate-limited
 *        per IP to make brute-forcing impractical.
 *
 *   GET  /api/answer?day=<N>&tz=<IANA tz>
 *        The real answer for a day, but ONLY if that day has unlocked.
 *        Used once a puzzle is finished, to show the result banner/share
 *        text and swap in the reveal image.
 *
 *   POST /api/event   — unchanged: records a completed attempt for the
 *                       stats dashboard (see /api/stats).
 *   GET  /api/stats    — unchanged: your token-gated stats dashboard feed.
 *
 * No player identity is ever stored anywhere.
 */

/* =========================================================================
   PUZZLE DATABASE — the only copy of the answers now lives here. To add a
   new day, append an entry with the next sequential day number; it goes
   live automatically on its corresponding calendar date (see DAY SCHEDULE
   below) and is completely invisible to clients — even via dev tools —
   until then.
   - `tournament` can be a single string, or an array of strings if more
     than one answer should count as correct (e.g. a Stage that also
     counted as that Stage's Title Matches). The first entry is used as
     the display string.
   ========================================================================= */
const ROUNDS = [
  {
    day: 1, difficulty: "Silver",
    team1: "London Spitfire", team2: "Philadelphia Fusion",
    year: 2018, tournament: "Playoffs",
    image: "images/Day 1.png",
    revealImage: "images/Day 1 Answer.png"
  },
  {
    day: 2, difficulty: "Gold",
    team1: "London Spitfire", team2: "Los Angeles Gladiators",
    year: 2018, tournament: "Playoffs",
    image: "images/Day 2.png",
    revealImage: "images/Day 2 Answer.png"
  },
  {
    day: 3, difficulty: "Masters",
    team1: "Toronto Ultra", team2: "ZETA DIVISION",
    year: 2024, tournament: "Esports World Cup",
    image: "images/Day 3.png",
    revealImage: "images/Day 3 Answer.png"
  },
  {
    day: 4, difficulty: "Bronze",
    team1: "Shanghai Dragons", team2: "Boston Uprising",
    year: 2019, tournament: "Stage 1",
    image: "images/Day 4.png",
    revealImage: "images/Day 4 Answer.png"
  },
  {
    day: 5, difficulty: "Grandmaster",
    team1: "London Spitfire", team2: "Atlanta Reign",
    year: 2023, tournament: "Playoffs",
    image: "images/Day 5.png",
    revealImage: "images/Day 5 Answer.png"
  },
  {
    day: 6, difficulty: "Champion",
    team1: "Toronto Defiant", team2: "Washington Justice",
    year: 2021, tournament: ["Countdown Cup Qualifiers", "Stage 4"],
    image: "images/Day 6.png",
    revealImage: "images/Day 6 Answer.png"
  },
  {
    day: 7, difficulty: "Platinum",
    team1: "Crazy Raccoon", team2: "Team Falcons",
    year: 2024, tournament: ["World Finals", "Playoffs"],
    image: "images/Day 7.png",
    revealImage: "images/Day 7 Answer.png"
  },
   {
    day: 8, difficulty: "Diamond",
    team1: "New York Excelsior", team2: "Houston Outlaws",
    year: 2019, tournament: "Stage 1",
    image: "images/Day 8.png",
    revealImage: "images/Day 8 Answer.png"
  },
   {
    day: 9, difficulty: "Platinum",
    team1: "Seoul Dynasty", team2: "Shanghai Dragons",
    year: 2020, tournament: "May Melee",
    image: "images/Day 9.png",
    revealImage: "images/Day 9 Answer.png"
  },
   {
    day: 10, difficulty: "Gold",
    team1: "Dallas Fuel", team2: "Spacestation Gaming",
    year: 2026, tournament: "Stage 1",
    image: "images/Day 10.png",
    revealImage: "images/Day 10 Answer.png"
  },
   {
    day: 11, difficulty: "Grandmaster",
    team1: "Vegas Eternal", team2: "London Spitfire",
    year: 2023, tournament: ["Spring Stage Qualifiers", "Stage 1"],
    image: "images/Day 11.png",
    revealImage: "images/Day 11 Answer.png"
  },
   {
    day: 12, difficulty: "Platinum",
    team1: "New York Excelsior", team2: "Florida Mayhem",
    year: 2018, tournament: "Stage 2",
    image: "images/Day 12.png",
    revealImage: "images/Day 12 Answer.png"
  },
   {
    day: 13, difficulty: "Masters",
    team1: "London Spitfire", team2: "Washington Justice",
    year: 2020, tournament: "Season 3 Regular Season",
    image: "images/Day 13.png",
    revealImage: "images/Day 13 Answer.png"
  },
   {
    day: 14, difficulty: "Diamond",
    team1: "Chengdu Hunters", team2: "Los Angeles Gladiators",
    year: 2021, tournament: "Countdown Cup",
    image: "images/Day 14.png",
    revealImage: "images/Day 14 Answer.png"
  },
   {
    day: 15, difficulty: "Gold",
    team1: "NTMR", team2: "Crazy Raccoon",
    year: 2025, tournament: "Champions Clash",
    image: "images/Day 15.png",
    revealImage: "images/Day 15 Answer.png"
  },
   {
    day: 16, difficulty: "Silver",
    team1: "Paris Eternal", team2: "Atlanta Reign",
    year: 2019, tournament: "Stage 1",
    image: "images/Day 16.png",
    revealImage: "images/Day 16 Answer.png"
  },
   {
    day: 17, difficulty: "Platinum",
    team1: "Paris Eternal", team2: "Philadelphia Fusion",
    year: 2020, tournament: "Summer Showdown",
    image: "images/Day 17.png",
    revealImage: "images/Day 17 Answer.png"
  },
   {
    day: 18, difficulty: "Grandmaster",
    team1: "NTMR", team2: "Spacestation Gaming",
    year: 2025, tournament: "Stage 3",
    image: "images/Day 18.png",
    revealImage: "images/Day 18 Answer.png"
  },
 {
    day: 19, difficulty: "Grandmaster",
    team1: "Paris Eternal", team2: "Florida Mayhem",
    year: 2022, tournament: ["Kickoff Clash Qualifiers", "Stage 1"],
    image: "images/Day 19.png",
    revealImage: "images/Day 19 Answer.png"
  },
{
    day: 20, difficulty: "Bronze",
    team1: "Spacestation Gaming", team2: "ZETA DIVISION",
    year: 2026, tournament: "Champions Clash",
    image: "images/Day 20.png",
    revealImage: "images/Day 20 Answer.png"
  },
{
    day: 21, difficulty: "Grandmaster",
    team1: "Dallas Fuel", team2: "San Francisco Shock",
    year: 2018, tournament: "Stage 3",
    image: "images/Day 21.png",
    revealImage: "images/Day 21 Answer.png"
  },
   {
    day: 22, difficulty: "Gold",
    team1: "Spacestation Gaming", team2: "Sakura Esports",
    year: 2025, tournament: "Stage 3 Playoffs",
    image: "images/Day 22.png",
    revealImage: "images/Day 22 Answer.png"
  },
   {
    day: 23, difficulty: "Platinum",
    team1: "VARREL", team2: "Crazy Raccoon",
    year: 2025, tournament: ["Esports World Cup", "Midseason Championship"],
    image: "images/Day 23.png",
    revealImage: "images/Day 23 Answer.png"
  },
   {
    day: 24, difficulty: "Champion",
    team1: "Houston Outlaws", team2: "Washington Justice",
    year: 2021, tournament: ["Countdown Cup Qualifiers", "Stage 4"],
    image: "images/Day 24.png",
    revealImage: "images/Day 24 Answer.png"
  },
   {
    day: 25, difficulty: "Bronze",
    team1: "San Francisco Shock", team2: "Atlanta Reign",
    year: 2021, tournament: "Playoffs",
    image: "images/Day 25.png",
    revealImage: "images/Day 25 Answer.png"
  },
   {
    day: 26, difficulty: "Grandmaster",
    team1: "Washington Justice", team2: "New York Excelsior",
    year: 2019, tournament: "Stage 1",
    image: "images/Day 26.png",
    revealImage: "images/Day 26 Answer.png"
  },
   {
    day: 27, difficulty: "Bronze",
    team1: "ZETA DIVISION", team2: "Twisted Minds",
    year: 2026, tournament: ["Esports World Cup", "Midseason Championship"],
    image: "images/Day 27.png",
    revealImage: "images/Day 27 Answer.png"
  },
 {
    day: 28, difficulty: "Platinum",
    team1: "Boston Uprising", team2: "Houston Outlaws",
    year: 2022, tournament: ["Midseason Madness Qualifiers", "Stage 2"],
    image: "images/Day 28.png",
    revealImage: "images/Day 28 Answer.png"
  },
{
    day: 29, difficulty: "Grandmaster",
    team1: "Seoul Dynasty", team2: "Philadelphia Fusion",
    year: 2022, tournament: ["Midseason Madness Qualifiers", "Stage 2"],
    image: "images/Day 29.png",
    revealImage: "images/Day 29 Answer.png"
  },
{
    day: 30, difficulty: "Masters",
    team1: "Florida Mayhem", team2: "Washington Justice",
    year: 2020, tournament: "Season 3 Regular Season",
    image: "images/Day 30.png",
    revealImage: "images/Day 30 Answer.png"
  },
{
    day: 31, difficulty: "Platinum",
    team1: "Virtus.pro", team2: "Gen.G",
    year: 2025, tournament: "Stage 3 Playoffs",
    image: "images/Day 31.png",
    revealImage: "images/Day 31 Answer.png"
  },
{
    day: 32, difficulty: "Gold",
    team1: "Atlanta Reign", team2: "San Francisco Shock",
    year: 2019, tournament: "Playoffs",
    image: "images/Day 32.png",
    revealImage: "images/Day 32 Answer.png"
  },
{
    day: 33, difficulty: "Champion",
    team1: "Atlanta Reign", team2: "Paris Eternal",
    year: 2020, tournament: "Season 3 Regular Season",
    image: "images/Day 33.png",
    revealImage: "images/Day 33 Answer.png"
  },
   {
    day: 34, difficulty: "Diamond",
    team1: "Los Angeles Valiant", team2: "Dallas Fuel",
    year: 2020, tournament: "Season 3 Regular Season",
    image: "images/Day 34.png",
    revealImage: "images/Day 34 Answer.png"
  },
   {
    day: 35, difficulty: "Grandmaster",
    team1: "New York Excelsior", team2: "Atlanta Reign",
    year: 2022, tournament: ["Countdown Cup Qualifiers", "Stage 4"],
    image: "images/Day 35.png",
    revealImage: "images/Day 35 Answer.png"
  },
   {
    day: 36, difficulty: "Gold",
    team1: "Atlanta Reign", team2: "London Spitfire",
    year: 2019, tournament: "Stage 2",
    image: "images/Day 36.png",
    revealImage: "images/Day 36 Answer.png"
  },
   {
    day: 37, difficulty: "Diamond",
    team1: "Vancouver Titans", team2: "Houston Outlaws",
    year: 2021, tournament: ["Summer Showdown Qualifiers", "Stage 3"],
    image: "images/Day 37.png",
    revealImage: "images/Day 37 Answer.png"
  },
   {
    day: 38, difficulty: "Silver",
    team1: "San Francisco Shock", team2: "Vancouver Titans",
    year: 2019, tournament: "Playoffs",
    image: "images/Day 38.png",
    revealImage: "images/Day 38 Answer.png"
  },
   {
    day: 39, difficulty: "Diamond",
    team1: "Toronto Defiant", team2: "Atlanta Reign",
    year: 2020, tournament: "Season 3 Regular Season",
    image: "images/Day 39.png",
    revealImage: "images/Day 39 Answer.png"
  },
   {
    day: 40, difficulty: "Champion",
    team1: "Houston Outlaws", team2: "London Spitfire",
    year: 2021, tournament: ["May Melee Qualifiers", "Stage 1"],
    image: "images/Day 40.png",
    revealImage: "images/Day 40 Answer.png"
  },
   {
    day: 41, difficulty: "Gold",
    team1: "Boston Uprising", team2: "Philadelphia Fusion",
    year: 2018, tournament: "Stage 4",
    image: "images/Day 41.png",
    revealImage: "images/Day 41 Answer.png"
  },
   {
    day: 42, difficulty: "Silver",
    team1: "Seoul Dynasty", team2: "San Francisco Shock",
    year: 2020, tournament: ["Playoffs", "World Finals"],
    image: "images/Day 42.png",
    revealImage: "images/Day 42 Answer.png"
  },
   {
    day: 43, difficulty: "Gold",
    team1: "Boston Uprising", team2: "New York Excelsior",
    year: 2018, tournament: "Stage 1",
    image: "images/Day 43.png",
    revealImage: "images/Day 43 Answer.png"
  },
   {
    day: 44, difficulty: "Masters",
    team1: "Hangzhou Spark", team2: "Los Angeles Gladiators",
    year: 2022, tournament: "Midseason Madness",
    image: "images/Day 44.png",
    revealImage: "images/Day 44 Answer.png"
  },
   {
    day: 45, difficulty: "Bronze",
    team1: "Philadelphia Fusion", team2: "Vancouver Titans",
    year: 2020, tournament: "Season 3 Regular Season",
    image: "images/Day 45.png",
    revealImage: "images/Day 45 Answer.png"
  },
   {
    day: 46, difficulty: "Platinum",
    team1: "San Francisco Shock", team2: "Boston Uprising",
    year: 2020, tournament: "Season 3 Regular Season",
    image: "images/Day 46.png",
    revealImage: "images/Day 46 Answer.png"
  },
   {
    day: 47, difficulty: "Gold",
    team1: "Al Qadsiah", team2: "Twisted Minds",
    year: 2025, tournament: ["World Finals", "Playoffs"],
    image: "images/Day 47.png",
    revealImage: "images/Day 47 Answer.png"
  },
   {
    day: 48, difficulty: "Platinum",
    team1: "Shanghai Dragons", team2: "Dallas Fuel",
    year: 2021, tournament: "May Melee",
    image: "images/Day 48.png",
    revealImage: "images/Day 48 Answer.png"
  },
   {
    day: 49, difficulty: "Platinum",
    team1: "London Spitfire", team2: "New York Excelsior",
    year: 2018, tournament: "Stage 2",
    image: "images/Day 49.png",
    revealImage: "images/Day 49 Answer.png"
  },
   {
    day: 50, difficulty: "Champion",
    team1: "Team Vision", team2: "Goud Guys",
    year: 2025, tournament: "Stage 3",
    image: "images/Day 50.png",
    revealImage: "images/Day 50 Answer.png"
  },
   {
    day: 51, difficulty: "Gold",
    team1: "Houston Outlaws", team2: "Florida Mayhem",
    year: 2023, tournament: ["Playoffs", "World Finals"],
    image: "images/Day 51.png",
    revealImage: "images/Day 51 Answer.png"
  },
   {
    day: 52, difficulty: "Platinum",
    team1: "London Spitfire", team2: "New York Excelsior",
    year: 2018, tournament: ["Stage 1 Title Matches", "Stage 1 Playoffs"],
    image: "images/Day 52.png",
    revealImage: "images/Day 52 Answer.png"
  },
   {
    day: 53, difficulty: "Masters",
    team1: "Paris Eternal", team2: "San Francisco Shock",
    year: 2020, tournament: "Summer Showdown",
    image: "images/Day 53.png",
    revealImage: "images/Day 53 Answer.png"
  },
   {
    day: 54, difficulty: "Diamond",
    team1: "Houston Outlaws", team2: "San Francisco Shock",
    year: 2021, tournament: ["May Melee Qualifiers", "Stage 1"],
    image: "images/Day 54.png",
    revealImage: "images/Day 54 Answer.png"
  },
   {
    day: 55, difficulty: "Gold",
    team1: "San Francisco Shock", team2: "Dallas Fuel",
    year: 2022, tournament: ["Playoffs", "World Finals"],
    image: "images/Day 55.png",
    revealImage: "images/Day 55 Answer.png"
  },
   {
    day: 56, difficulty: "Diamond",
    team1: "United States", team2: "South Korea",
    year: 2016, tournament: "Overwatch World Cup",
    image: "images/Day 56.png",
    revealImage: "images/Day 56 Answer.png"
  },
    {
    day: 57, difficulty: "Diamond",
    team1: "United States", team2: "Germany",
    year: 2017, tournament: "Overwatch World Cup",
    image: "images/Day 57.png",
    revealImage: "images/Day 57 Answer.png"
  },
    {
    day: 58, difficulty: "Diamond",
    team1: "San Francisco Shock", team2: "Vancouver Titans",
    year: 2019, tournament: ["Stage 1 Playoffs", "Stage 1 Title Matches"],
    image: "images/Day 58.png",
    revealImage: "images/Day 58 Answer.png"
  },
   {
    day: 59, difficulty: "Platinum",
    team1: "United Kingdom", team2: "United States",
    year: 2018, tournament: "Overwatch World Cup",
    image: "images/Day 59.png",
    revealImage: "images/Day 59 Answer.png"
  },
   {
    day: 60, difficulty: "Silver",
    team1: "United States", team2: "Mexico",
    year: 2026, tournament: "Overwatch World Cup Online Qualifiers",
    image: "images/Day 60.png",
    revealImage: "images/Day 60 Answer.png"
  },
   {
    day: 61, difficulty: "Masters",
    team1: "New York Excelsior", team2: "Washington Justice",
    year: 2019, tournament: "Stage 2",
    image: "images/Day 61.png",
    revealImage: "images/Day 61 Answer.png"
  },
   {
    day: 62, difficulty: "Bronze",
    team1: "Philadelphia Fusion", team2: "London Spitfire",
    year: 2018, tournament: "Playoffs",
    image: "images/Day 62.png",
    revealImage: "images/Day 62 Answer.png"
  },
   {
    day: 63, difficulty: "Diamond",
    team1: "Los Angeles Gladiators", team2: "Los Angeles Valiant",
    year: 2018, tournament: "Stage 3",
    image: "images/Day 63.png",
    revealImage: "images/Day 63 Answer.png"
  },
   {
    day: 64, difficulty: "Diamond",
    team1: "Houston Outlaws", team2: "San Francisco Shock",
    year: 2021, tournament: ["May Melee Qualifiers", "Stage 1"],
    image: "images/Day 64.png",
    revealImage: "images/Day 64 Answer.png"
  },
   {
    day: 65, difficulty: "Gold",
    team1: "France", team2: "South Korea",
    year: 2026, tournament: "Overwatch World Cup",
    image: "images/Day 65.png",
    revealImage: "images/Day 65 Answer.png"
  },
   {
    day: 66, difficulty: "Platinum",
    team1: "Saudi Arabia", team2: "China",
    year: 2023, tournament: "Overwatch World Cup",
    image: "images/Day 66.png",
    revealImage: "images/Day 66 Answer.png"
  },
   {
    day: 67, difficulty: "Grandmaster",
    team1: "Washington Justice", team2: "Vancouver Titans",
    year: 2022, tournament: ["Midseason Madness Qualifiers", "Stage 2"],
    image: "images/Day 67.png",
    revealImage: "images/Day 67 Answer.png"
  },
   {
    day: 68, difficulty: "Bronze",
    team1: "France", team2: "South Korea",
    year: 2026, tournament: "Overwatch World Cup",
    image: "images/Day 68.png",
    revealImage: "images/Day 68 Answer.png"
  },
   {
    day: 69, difficulty: "Grandmaster",
    team1: "Boston Uprising", team2: "Houston Outlaws",
    year: 2020, tournament: "Season 3 Regular Season",
    image: "images/Day 69.png",
    revealImage: "images/Day 69 Answer.png"
  },
   {
    day: 70, difficulty: "Diamond",
    team1: "Crazy Raccoon", team2: "Team Falcons",
    year: 2024, tournament: "Dallas Major",
    image: "images/Day 70.png",
    revealImage: "images/Day 70 Answer.png"
  },
   {
    day: 71, difficulty: "Silver",
    team1: "San Francisco Shock", team2: "Vancouver Titans",
    year: 2019, tournament: "Playoffs",
    image: "images/Day 71.png",
    revealImage: "images/Day 71 Answer.png"
  },
   {
    day: 72, difficulty: "Masters",
    team1: "Al Qadsiah", team2: "Twisted Minds",
    year: 2025, tournament: "Stage 2 Playoffs",
    image: "images/Day 72.png",
    revealImage: "images/Day 72 Answer.png"
  },
   {
    day: 73, difficulty: "Platinum",
    team1: "Canada", team2: "South Korea",
    year: 2017, tournament: "Overwatch World Cup",
    image: "images/Day 73.png",
    revealImage: "images/Day 73 Answer.png"
  },
    {
    day: 74, difficulty: "Masters",
    team1: "London Spitfire", team2: "Toronto Defiant",
    year: 2023, tournament: "Play-Ins",
    image: "images/Day 74.png",
    revealImage: "images/Day 74 Answer.png"
  },
   {
    day: 75, difficulty: "Diamond",
    team1: "Vancouver Titans", team2: "Chengdu Hunters",
    year: 2019, tournament: "Stage 1",
    image: "images/Day 75.png",
    revealImage: "images/Day 75 Answer.png"
  },
   {
    day: 76, difficulty: "Platinum",
    team1: "Seoul Dynasty", team2: "New York Excelsior",
    year: 2019, tournament: "Stage 1 Playoffs",
    image: "images/Day 76.png",
    revealImage: "images/Day 76 Answer.png"
  },
   {
    day: 77, difficulty: "Masters",
    team1: "Los Angeles Valiant", team2: "San Francisco Shock",
    year: 2020, tournament: "Season 3 Regular Season",
    image: "images/Day 77.png",
    revealImage: "images/Day 77 Answer.png"
  },
   {
    day: 78, difficulty: "Masters",
    team1: "Shanghai Dragons", team2: "Dallas Fuel",
    year: 2019, tournament: "Stage 1",
    image: "images/Day 78.png",
    revealImage: "images/Day 78 Answer.png"
  },
   {
    day: 79, difficulty: "Diamond",
    team1: "Los Angeles Gladiators", team2: "San Francisco Shock",
    year: 2021, tournament: ["May Melee Qualifiers", "Stage 1"],
    image: "images/Day 79.png",
    revealImage: "images/Day 79 Answer.png"
  },
   {
    day: 80, difficulty: "Platinum",
    team1: "Toronto Defiant", team2: "Twisted Minds",
    year: 2024, tournament: ["World Finals", "Playoffs"],
    image: "images/Day 80.png",
    revealImage: "images/Day 80 Answer.png"
  },
   {
    day: 81, difficulty: "Diamond",
    team1: "Los Angeles Valiant", team2: "Dallas Fuel",
    year: 2018, tournament: "Stage 1",
    image: "images/Day 81.png",
    revealImage: "images/Day 81 Answer.png"
  },
   {
    day: 82, difficulty: "Grandmaster",
    team1: "Chengdu Hunters", team2: "Shanghai Dragons",
    year: 2021, tournament: "Summer Showdown",
    image: "images/Day 82.png",
    revealImage: "images/Day 82 Answer.png"
  },
   {
    day: 83, difficulty: "Diamond",
    team1: "Atlanta Reign", team2: "Washington Justice",
    year: 2019, tournament: "Stage 2",
    image: "images/Day 83.png",
    revealImage: "images/Day 83 Answer.png"
  },
   {
    day: 84, difficulty: "Platinum",
    team1: "Los Angeles Valiant", team2: "Florida Mayhem",
    year: 2018, tournament: "Stage 3",
    image: "images/Day 84.png",
    revealImage: "images/Day 84 Answer.png"
  },
   {
    day: 85, difficulty: "Platinum",
    team1: "Vancouver Titans", team2: "San Francisco Shock",
    year: 2019, tournament: "Playoffs",
    image: "images/Day 85.png",
    revealImage: "images/Day 85 Answer.png"
  },
   {
    day: 86, difficulty: "Masters",
    team1: "Quick Esports", team2: "Al Qadsiah",
    year: 2025, tournament: "Stage 3",
    image: "images/Day 86.png",
    revealImage: "images/Day 86 Answer.png"
  },
   {
    day: 87, difficulty: "Masters",
    team1: "Toronto Defiant", team2: "Chengdu Hunters",
    year: 2019, tournament: "Stage 1",
    image: "images/Day 87.png",
    revealImage: "images/Day 87 Answer.png"
  },
   {
    day: 88, difficulty: "Masters",
    team1: "Dallas Fuel", team2: "San Francisco Shock",
    year: 2021, tournament: ["June Joust Qualifiers", "Stage 2"],
    image: "images/Day 88.png",
    revealImage: "images/Day 88 Answer.png"
  },
   {
    day: 89, difficulty: "Grandmaster",
    team1: "Sakura Esports", team2: "NTMR",
    year: 2025, tournament: "Stage 3 Playoffs",
    image: "images/Day 89.png",
    revealImage: "images/Day 89 Answer.png"
  },
   {
    day: 90, difficulty: "Masters",
    team1: "Gen.G", team2: "Team Peps",
    year: 2025, tournament: "Stage 3 Playoffs",
    image: "images/Day 90.png",
    revealImage: "images/Day 90 Answer.png"
  },
   {
    day: 91, difficulty: "Platinum",
    team1: "San Francisco Shock", team2: "Los Angeles Valiant",
    year: 2018, tournament: "Stage 1",
    image: "images/Day 91.png",
    revealImage: "images/Day 91 Answer.png"
  },
   {
    day: 92, difficulty: "Masters",
    team1: "Seoul Dynasty", team2: "Shanghai Dragons",
    year: 2021, tournament: ["June Joust Qualifiers", "Stage 2"],
    image: "images/Day 92.png",
    revealImage: "images/Day 92 Answer.png"
  },
   {
    day: 93, difficulty: "Platinum",
    team1: "Los Angeles Gladiators", team2: "Los Angeles Valiant",
    year: 2023, tournament: ["Summer Stage Qualifiers", "Stage 2"],
    image: "images/Day 93.png",
    revealImage: "images/Day 93 Answer.png"
  },
   {
    day: 94, difficulty: "Diamond",
    team1: "Team Falcons", team2: "Crazy Raccoon",
    year: 2024, tournament: "Dallas Major",
    image: "images/Day 94.png",
    revealImage: "images/Day 94 Answer.png"
  },
   {
    day: 95, difficulty: "Diamond",
    team1: "New York Excelsior", team2: "Seoul Dynasty",
    year: 2018, tournament: "Stage 2",
    image: "images/Day 95.png",
    revealImage: "images/Day 95 Answer.png"
  },
   {
    day: 96, difficulty: "Gold",
    team1: "Hangzhou Spark", team2: "Atlanta Reign",
    year: 2023, tournament: "Playoffs",
    image: "images/Day 96.png",
    revealImage: "images/Day 96 Answer.png"
  },
   {
    day: 97, difficulty: "Platinum",
    team1: "London Spitfire", team2: "Toronto Defiant",
    year: 2021, tournament: ["May Melee Qualifiers", "Stage 1"],
    image: "images/Day 97.png",
    revealImage: "images/Day 97 Answer.png"
  },
   {
    day: 98, difficulty: "Masters",
    team1: "Washington Justice", team2: "Dallas Fuel",
    year: 2020, tournament: "Season 3 Regular Season",
    image: "images/Day 98.png",
    revealImage: "images/Day 98 Answer.png"
  },
   {
    day: 99, difficulty: "Silver",
    team1: "United States", team2: "China",
    year: 2019, tournament: "Overwatch World Cup",
    image: "images/Day 99.png",
    revealImage: "images/Day 99 Answer.png"
  },
   {
    day: 100, difficulty: "Gold",
    team1: "Toronto Defiant", team2: "NRG Shock",
    year: 2024, tournament: "Stage 3 Playoffs",
    image: "images/Day 100.png",
    revealImage: "images/Day 100 Answer.png"
  },
   {
    day: 101, difficulty: "Platinum",
    team1: "Shanghai Dragons", team2: "San Francisco Shock",
    year: 2019, tournament: "Stage 3 Playoffs",
    image: "images/Day 101.png",
    revealImage: "images/Day 101 Answer.png"
  },
   {
    day: 102, difficulty: "Diamond",
    team1: "NTMR", team2: "Toronto Defiant",
    year: 2024, tournament: "Stage 4 Playoffs",
    image: "images/Day 102.png",
    revealImage: "images/Day 102 Answer.png"
  },
   {
    day: 103, difficulty: "Platinum",
    team1: "Los Angeles Gladiators", team2: "San Francisco Shock",
    year: 2022, tournament: "Midseason Madness",
    image: "images/Day 103.png",
    revealImage: "images/Day 103 Answer.png"
  },
   {
    day: 104, difficulty: "Diamond",
    team1: "Dallas Fuel", team2: "Los Angeles Valiant",
    year: 2020, tournament: "Season 3 Regular Season",
    image: "images/Day 104.png",
    revealImage: "images/Day 104 Answer.png"
  },
   {
    day: 105, difficulty: "Diamond",
    team1: "Toronto Defiant", team2: "San Francisco Shock",
    year: 2020, tournament: "Season 3 Regular Season",
    image: "images/Day 105.png",
    revealImage: "images/Day 105 Answer.png"
  },
   {
    day: 106, difficulty: "Bronze",
    team1: "Virtus.pro", team2: "Twisted Minds",
    year: 2026, tournament: "Stage 3",
    image: "images/Day 106.png",
    revealImage: "images/Day 106 Answer.png"
  },
   {
    day: 107, difficulty: "Masters",
    team1: "Philadelphia Fusion", team2: "Paris Eternal",
    year: 2020, tournament: "Countdown Cup",
    image: "images/Day 107.png",
    revealImage: "images/Day 107 Answer.png"
  },
   {
    day: 108, difficulty: "Champion",
    team1: "Ataraxia", team2: "Peace and Love",
    year: 2024, tournament: "Stage 2",
    image: "images/Day 108.png",
    revealImage: "images/Day 108 Answer.png"
  },
   {
    day: 109, difficulty: "Bronze",
    team1: "Geekay Esports", team2: "Twisted Minds",
    year: 2026, tournament: "Stage 3",
    image: "images/Day 109.png",
    revealImage: "images/Day 109 Answer.png"
  },
   {
    day: 110, difficulty: "Gold",
    team1: "1234", team2: "Twisted Minds",
    year: 2026, tournament: "Stage 3",
    image: "images/Day 110.png",
    revealImage: "images/Day 110 Answer.png"
  },
   {
    day: 111, difficulty: "Silver",
    team1: "New York Excelsior", team2: "Houston Outlaws",
    year: 2018, tournament: "Stage 1",
    image: "images/Day 111.png",
    revealImage: "images/Day 111 Answer.png"
  },
   {
    day: 112, difficulty: "Platinum",
    team1: "Toronto Defiant", team2: "Houston Outlaws",
    year: 2022, tournament: "Kickoff Clash",
    image: "images/Day 112.png",
    revealImage: "images/Day 112 Answer.png"
  },
   {
    day: 113, difficulty: "Grandmaster",
    team1: "Sheer Cold", team2: "AWW YEAH",
    year: 2024, tournament: "Stage 1",
    image: "images/Day 113.png",
    revealImage: "images/Day 113 Answer.png"
  },
   {
    day: 114, difficulty: "Silver",
    team1: "Atlanta Reign", team2: "San Francisco Shock",
    year: 2019, tournament: "Playoffs",
    image: "images/Day 114.png",
    revealImage: "images/Day 114 Answer.png"
  },
   {
    day: 115, difficulty: "Gold",
    team1: "Weibo Gaming", team2: "Team Falcons",
    year: 2026, tournament: ["Midseason Championship", "Esports World Cup"],
    image: "images/Day 115.png",
    revealImage: "images/Day 115 Answer.png"
  },
   {
    day: 116, difficulty: "Gold",
    team1: "Team Falcons", team2: "Twisted Minds",
    year: 2025, tournament: ["World Finals", "Playoffs"],
    image: "images/Day 116.png",
    revealImage: "images/Day 116 Answer.png"
  },
   {
    day: 117, difficulty: "Diamond",
    team1: "Team Liquid", team2: "DhillDucks",
    year: 2025, tournament: "Stage 3",
    image: "images/Day 117.png",
    revealImage: "images/Day 117 Answer.png"
  },
   {
    day: 118, difficulty: "Platinum",
    team1: "Saudi Arabia", team2: "China",
    year: 2023, tournament: "Overwatch World Cup",
    image: "images/Day 118.png",
    revealImage: "images/Day 118 Answer.png"
  },
   {
    day: 119, difficulty: "Grandmaster",
    team1: "Paris Eternal", team2: "Atlanta Reign",
    year: 2021, tournament: ["May Melee Qualifiers", "Stage 1"],
    image: "images/Day 119.png",
    revealImage: "images/Day 119 Answer.png"
  },
   {
    day: 120, difficulty: "Masters",
    team1: "Los Angeles Gladiators", team2: "Houston Outlaws",
    year: 2020, tournament: "Season 3 Regular Season", 
    image: "images/Day 120.png",
    revealImage: "images/Day 120 Answer.png"
  },
   {
    day: 121, difficulty: "Diamond",
    team1: "Seoul Dynasty", team2: "New York Excelsior",
    year: 2019, tournament: "Stage 1 Playoffs", 
    image: "images/Day 121.png",
    revealImage: "images/Day 121 Answer.png"
  },
   {
    day: 122, difficulty: "Platinum",
    team1: "London Spitfire", team2: "San Francisco Shock",
    year: 2019, tournament: "Playoffs", 
    image: "images/Day 122.png",
    revealImage: "images/Day 122 Answer.png"
  },
   {
    day: 123, difficulty: "Diamond",
    team1: "Philadelphia Fusion", team2: "New York Excelsior",
    year: 2018, tournament: ["Stage 2 Title Matches", "Stage 2 Playoffs"], 
    image: "images/Day 123.png",
    revealImage: "images/Day 123 Answer.png"
  },
   {
    day: 124, difficulty: "Masters",
    team1: "San Francisco Shock", team2: "Dallas Fuel",
    year: 2022, tournament: "Summer Showdown", 
    image: "images/Day 124.png",
    revealImage: "images/Day 124 Answer.png"
  },
   {
    day: 125, difficulty: "Silver",
    team1: "Twisted Minds", team2: "Team Peps",
    year: 2026, tournament: "Stage 3 Playoffs", 
    image: "images/Day 125.png",
    revealImage: "images/Day 125 Answer.png"
  },
   {
    day: 126, difficulty: "Platinum",
    team1: "China", team2: "South Korea",
    year: 2023, tournament: "Overwatch World Cup", 
    image: "images/Day 126.png",
    revealImage: "images/Day 126 Answer.png"
  },
   {
    day: 127, difficulty: "Diamond",
    team1: "Houston Outlaws", team2: "London Spitfire",
    year: 2021, tournament: ["May Melee Qualifiers", "Stage 1"], 
    image: "images/Day 127.png",
    revealImage: "images/Day 127 Answer.png"
  },
   {
    day: 128, difficulty: "Diamond",
    team1: "Shanghai Dragons", team2: "Chengdu Hunters",
    year: 2022, tournament: ["Kickoff Clash Qualifiers", "Stage 1"], 
    image: "images/Day 128.png",
    revealImage: "images/Day 128 Answer.png"
  },
   {
    day: 129, difficulty: "Platinum",
    team1: "Atlanta Reign", team2: "London Spitfire",
    year: 2022, tournament: "Midseason Madness", 
    image: "images/Day 129.png",
    revealImage: "images/Day 129 Answer.png"
  },
   {
    day: 130, difficulty: "Champion",
    team1: "VEC", team2: "From The Gamer",
    year: 2025, tournament: "Stage 1", 
    image: "images/Day 130.png",
    revealImage: "images/Day 130 Answer.png"
  },
   {
    day: 131, difficulty: "Gold",
    team1: "Twisted Minds", team2: "Crazy Raccoon",
    year: 2025, tournament: ["World Finals", "Playoffs"], 
    image: "images/Day 131.png",
    revealImage: "images/Day 131 Answer.png"
  },
   {
    day: 132, difficulty: "Silver",
    team1: "Philadelphia Fusion", team2: "London Spitfire",
    year: 2018, tournament: "Playoffs", 
    image: "images/Day 132.png",
    revealImage: "images/Day 132 Answer.png"
  },
   {
    day: 133, difficulty: "Masters",
    team1: "Sweden", team2: "United States",
    year: 2026, tournament: "Overwatch World Cup", 
    image: "images/Day 133.png",
    revealImage: "images/Day 133 Answer.png"
  },
   {
    day: 134, difficulty: "Masters",
    team1: "London Spitfire", team2: "Washington Justice",
    year: 2019, tournament: "Stage 3", 
    image: "images/Day 134.png",
    revealImage: "images/Day 134 Answer.png"
  },
   {
    day: 135, difficulty: "Masters",
    team1: "Seoul Dynasty", team2: "Philadelphia Fusion",
    year: 2022, tournament: ["Midseason Madness Qualifiers", "Stage 2"],
    image: "images/Day 135.png",
    revealImage: "images/Day 135 Answer.png"
  },
   {
    day: 136, difficulty: "Diamond",
    team1: "Twisted Minds", team2: "Al Qadsiah",
    year: 2025, tournament: ["Midseason Championship", "Esports World Cup"],
    image: "images/Day 136.png",
    revealImage: "images/Day 136 Answer.png"
  },
   {
    day: 137, difficulty: "Masters",
    team1: "Los Angeles Gladiators", team2: "San Francisco Shock",
    year: 2021, tournament: ["Summer Showdown Qualifiers", "Stage 3"],
    image: "images/Day 137.png",
    revealImage: "images/Day 137 Answer.png"
  },
   {
    day: 138, difficulty: "Champion",
    team1: "Spacestation Gaming", team2: "Rad Esports",
    year: 2025, tournament: "Stage 1",
    image: "images/Day 138.png",
    revealImage: "images/Day 138 Answer.png"
  },
   {
    day: 139, difficulty: "Masters",
    team1: "Team Vision", team2: "Al Qadsiah",
    year: 2025, tournament: "Stage 3",
    image: "images/Day 139.png",
    revealImage: "images/Day 139 Answer.png"
  },
   {
    day: 140, difficulty: "Masters",
    team1: "Canada", team2: "Germany",
    year: 2026, tournament: "Overwatch World Cup",
    image: "images/Day 140.png",
    revealImage: "images/Day 140 Answer.png"
  },
   {
    day: 141, difficulty: "Diamond",
    team1: "United Kingdom", team2: "Australia",
    year: 2026, tournament: "Overwatch World Cup",
    image: "images/Day 141.png",
    revealImage: "images/Day 141 Answer.png"
  },
   {
    day: 142, difficulty: "Masters",
    team1: "T1", team2: "Twisted Minds",
    year: 2026, tournament: "Pre-Season Bootcamp",
    image: "images/Day 142.png",
    revealImage: "images/Day 142 Answer.png"
  },
   {
    day: 143, difficulty: "Grandmaster",
    team1: "Guangzhou Charge", team2: "London Spitfire",
    year: 2019, tournament: "Stage 4",
    image: "images/Day 143.png",
    revealImage: "images/Day 143 Answer.png"
  },
   {
    day: 144, difficulty: "Platinum",
    team1: "Seoul Dynasty", team2: "Shanghai Dragons",
    year: 2020, tournament: "May Melee",
    image: "images/Day 144.png",
    revealImage: "images/Day 144 Answer.png"
  },
   {
    day: 145, difficulty: "Masters",
    team1: "Washington Justice", team2: "Boston Uprising",
    year: 2020, tournament: ["Summer Showdown Qualifiers", "Season 3 Regular Season"],
    image: "images/Day 145.png",
    revealImage: "images/Day 145 Answer.png"
  },
   {
    day: 146, difficulty: "Diamond",
    team1: "Washington Justice", team2: "Paris Eternal",
    year: 2020, tournament: "Playoffs",
    image: "images/Day 146.png",
    revealImage: "images/Day 146 Answer.png"
  },
   {
    day: 147, difficulty: "Diamond",
    team1: "Shanghai Dragons", team2: "Dallas Fuel",
    year: 2021, tournament: "June Joust",
    image: "images/Day 147.png",
    revealImage: "images/Day 147 Answer.png"
  },
   {
    day: 148, difficulty: "Diamond",
    team1: "Florida Mayhem", team2: "Atlanta Reign",
    year: 2022, tournament: ["Kickoff Clash Qualifiers", "Stage 1"],
    image: "images/Day 148.png",
    revealImage: "images/Day 148 Answer.png"
  },
   {
    day: 149, difficulty: "Silver",
    team1: "Spacestation Gaming", team2: "Team Peps",
    year: 2026, tournament: ["World Finals", "Playoffs"],
    image: "images/Day 149.png",
    revealImage: "images/Day 149 Answer.png"
  },
   {
    day: 150, difficulty: "Diamond",
    team1: "Paris Eternal", team2: "Vancouver Titans",
    year: 2019, tournament: "Stage 1",
    image: "images/Day 150.png",
    revealImage: "images/Day 150 Answer.png"
  },
   {
    day: 151, difficulty: "Grandmaster",
    team1: "San Francisco Shock", team2: "Boston Uprising",
    year: 2022, tournament: ["Summer Showdown Qualifiers", "Stage 3"],
    image: "images/Day 151.png",
    revealImage: "images/Day 151 Answer.png"
  },
   {
    day: 152, difficulty: "Bronze",
    team1: "Spacestation Gaming", team2: "Twisted Minds",
    year: 2026, tournament: ["World Finals", "Playoffs"],
    image: "images/Day 152.png",
    revealImage: "images/Day 152 Answer.png"
  },
   {
    day: 153, difficulty: "Platinum",
    team1: "Russia", team2: "South Korea",
    year: 2016, tournament: "Overwatch World Cup",
    image: "images/Day 153.png",
    revealImage: "images/Day 153 Answer.png"
  },
   {
    day: 154, difficulty: "Diamond",
    team1: "New York Excelsior", team2: "Boston Uprising",
    year: 2018, tournament: ["Stage 3 Title Matches", "Stage 3 Playoffs"],
    image: "images/Day 154.png",
    revealImage: "images/Day 154 Answer.png"
  },
   {
    day: 155, difficulty: "Diamond",
    team1: "Team Risk", team2: "Virtus.pro",
    year: 2026, tournament: "Stage 3",
    image: "images/Day 155.png",
    revealImage: "images/Day 155 Answer.png"
  },
   {
    day: 156, difficulty: "Diamond",
    team1: "New York Excelsior", team2: "Los Angeles Valiant",
    year: 2018, tournament: ["Stage 4 Title Matches", "Stage 4 Playoffs"],
    image: "images/Day 156.png",
    revealImage: "images/Day 156 Answer.png"
  },
   {
    day: 157, difficulty: "Bronze",
    team1: "T1", team2: "ZETA DIVISION",
    year: 2026, tournament: ["World Finals", "Playoffs"],
    image: "images/Day 157.png",
    revealImage: "images/Day 157 Answer.png"
  },
   {
    day: 158, difficulty: "Grandmaster",
    team1: "Seoul Dynasty", team2: "Shanghai Dragons",
    year: 2022, tournament: ["Kickoff Clash Qualifiers", "Stage 1"],
    image: "images/Day 158.png",
    revealImage: "images/Day 158 Answer.png"
  },
   {
    day: 159, difficulty: "Gold",
    team1: "United States", team2: "South Korea",
    year: 2016, tournament: "Overwatch World Cup",
    image: "images/Day 159.png",
    revealImage: "images/Day 159 Answer.png"
  },
   {
    day: 160, difficulty: "Platinum",
    team1: "Shanghai Dragons", team2: "San Francisco Shock",
    year: 2019, tournament: "Stage 3 Playoffs",
    image: "images/Day 160.png",
    revealImage: "images/Day 160 Answer.png"
  },
   {
    day: 161, difficulty: "Platinum",
    team1: "Washington Justice", team2: "Philadelphia Fusion",
    year: 2020, tournament: "Season 3 Regular Season",
    image: "images/Day 161.png",
    revealImage: "images/Day 161 Answer.png"
  },
   {
    day: 162, difficulty: "Diamond",
    team1: "Los Angeles Gladiators", team2: "Vancouver Titans",
    year: 2021, tournament: ["June Joust Qualifiers", "Stage 2"],
    image: "images/Day 162.png",
    revealImage: "images/Day 162 Answer.png"
  },
   {
    day: 163, difficulty: "Masters",
    team1: "New York Excelsior", team2: "San Francisco Shock",
    year: 2022, tournament: ["Summer Showdown Qualifiers", "Stage 3"],
    image: "images/Day 163.png",
    revealImage: "images/Day 163 Answer.png"
  },
   {
    day: 164, difficulty: "Grandmaster",
    team1: "Vegas Eternal", team2: "Boston Uprising",
    year: 2023, tournament: ["Spring Stage Qualifiers", "Stage 1"],
    image: "images/Day 164.png",
    revealImage: "images/Day 164 Answer.png"
  },
   {
    day: 165, difficulty: "Champion",
    team1: "New York Excelsior", team2: "Washington Justice",
    year: 2023, tournament: ["Summer Stage Qualifiers", "Stage 3"],
    image: "images/Day 165.png",
    revealImage: "images/Day 165 Answer.png"
  },
   {
    day: 166, difficulty: "Grandmaster",
    team1: "Boston Uprising", team2: "Florida Mayhem",
    year: 2023, tournament: ["Summer Stage Qualifiers", "Stage 3"],
    image: "images/Day 166.png",
    revealImage: "images/Day 166 Answer.png"
  },
   {
    day: 167, difficulty: "Masters",
    team1: "San Francisco Shock", team2: "Dallas Fuel",
    year: 2020, tournament: "Season 3 Regular Season",
    image: "images/Day 167.png",
    revealImage: "images/Day 167 Answer.png"
  },
   {
    day: 168, difficulty: "Silver",
    team1: "South Korea", team2: "Saudi Arabia",
    year: 2026, tournament: "Overwatch World Cup",
    image: "images/Day 168.png",
    revealImage: "images/Day 168 Answer.png"
  }
];

/* =========================================================================
   DAY SCHEDULE — same rule as before, just evaluated here instead of in
   the browser. Day 1 is live until DAY2_DATE; Day 2 goes live on that date;
   every day after is exactly one calendar day later. Each visitor still
   gets their new puzzle at THEIR OWN local midnight — the client tells us
   its IANA timezone (e.g. "Europe/London"), which is just a place name,
   not a manipulable clock value, and we compute "what date is it there"
   using the Worker's own trusted system clock. Changing your device clock
   has no effect at all now, since the Worker's clock is never influenced
   by the client in any way.

   (One inherent, minor edge case with ANY per-timezone daily rollover: a
   visitor could set their device's timezone — not clock — to somewhere
   like UTC+14 to see each new day up to ~a day early. That's a universal
   quirk of "local midnight" daily puzzles, not something specific to this
   implementation, and it only ever grants early access to a day that was
   going to unlock soon anyway — never a peek at truly future content.)
   ========================================================================= */
const DAY2_DATE = { year: 2026, month: 7, day: 18 }; // July 18, 2026

function getDayNumberForTz(tz) {
  const safeTz = isValidTimeZone(tz) ? tz : 'UTC';
  const now = new Date(); // the Worker's own system clock — not client-influenced
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const y = Number(parts.find(p => p.type === 'year').value);
  const m = Number(parts.find(p => p.type === 'month').value);
  const d = Number(parts.find(p => p.type === 'day').value);

  const localAsUTC = Date.UTC(y, m - 1, d);
  const day2AsUTC = Date.UTC(DAY2_DATE.year, DAY2_DATE.month - 1, DAY2_DATE.day);

  let day = localAsUTC < day2AsUTC ? 1 : 2 + Math.round((localAsUTC - day2AsUTC) / 86400000);
  const maxDefined = Math.max(...ROUNDS.map(r => r.day));
  return Math.min(day, maxDefined);
}

function isValidTimeZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 100) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch (e) {
    return false;
  }
}

function findRoundByDay(day) { return ROUNDS.find(r => r.day === day); }

function publicMeta(round, isArchive) {
  return {
    day: round.day,
    difficulty: round.difficulty || null,
    image: round.image,
    revealImage: round.revealImage || null,
    isArchive: !!isArchive,
  };
}

/* ---------------- answer-matching (ported from the old client code, byte
   for byte the same rules, just run here instead) ---------------- */
function norm(s) { return (s || '').toString().trim().toLowerCase(); }

function tournamentAnswers(r) { return Array.isArray(r.tournament) ? r.tournament : [r.tournament]; }
function tournamentDisplay(r) { return tournamentAnswers(r).join(' / '); }

function scoreTeamGuesses(guess1, guess2, answer1, answer2) {
  const g1 = norm(guess1), g2 = norm(guess2);
  const pool = [norm(answer1), norm(answer2)];
  let box1Ok = false, box2Ok = false;

  if (g1 === pool[0]) { box1Ok = true; pool[0] = null; }
  if (g2 === pool[1]) { box2Ok = true; pool[1] = null; }
  if (!box1Ok && pool.includes(g1)) { box1Ok = true; pool[pool.indexOf(g1)] = null; }
  if (!box2Ok && pool.includes(g2)) { box2Ok = true; pool[pool.indexOf(g2)] = null; }

  return { box1Ok, box2Ok };
}

/* ---------------- shared helpers ---------------- */
function cors(origin, allowedOrigin) {
  const allowOrigin = allowedOrigin && origin === allowedOrigin ? origin : (allowedOrigin ? 'null' : '*');
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
  };
}

function json(data, status, extraHeaders) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) },
  });
}

function originCheck(request, env, headers) {
  const origin = request.headers.get('Origin') || '';
  if (env.ALLOWED_ORIGIN && origin && origin !== env.ALLOWED_ORIGIN) {
    return json({ error: 'origin not allowed' }, 403, headers);
  }
  return null;
}

/* ---------------- simple per-IP rate limiting (D1-backed) ----------------
   Not perfect (D1 read-then-write isn't atomic under heavy concurrency),
   but more than enough to make scripted brute-forcing of /api/guess
   impractical without adding any new infrastructure. */
async function checkRateLimit(env, ip, limit, windowMs) {
  const now = Date.now();
  const row = await env.DB.prepare('SELECT window_start, count FROM rate_limit WHERE ip = ?').bind(ip).first();
  if (!row || now - row.window_start > windowMs) {
    await env.DB.prepare(
      `INSERT INTO rate_limit (ip, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(ip) DO UPDATE SET window_start = excluded.window_start, count = 1`
    ).bind(ip, now).run();
    return true;
  }
  if (row.count >= limit) return false;
  await env.DB.prepare('UPDATE rate_limit SET count = count + 1 WHERE ip = ?').bind(ip).run();
  return true;
}

/* ---------------- route handlers ---------------- */

async function handlePuzzle(request, env) {
  const origin = request.headers.get('Origin') || '';
  const headers = cors(origin, env.ALLOWED_ORIGIN);
  const blocked = originCheck(request, env, headers);
  if (blocked) return blocked;

  const url = new URL(request.url);
  const tz = url.searchParams.get('tz') || 'UTC';
  const currentDay = getDayNumberForTz(tz);
  const dayParam = url.searchParams.get('day');
  const targetDay = dayParam ? Number(dayParam) : currentDay;

  if (!Number.isInteger(targetDay) || targetDay < 1) {
    return json({ error: 'invalid day' }, 400, headers);
  }
  if (targetDay > currentDay) {
    return json({ error: 'not released yet' }, 403, headers);
  }
  const round = findRoundByDay(targetDay);
  if (!round) return json({ error: 'not found' }, 404, headers);

  return json({ ...publicMeta(round, targetDay < currentDay), currentDay }, 200, headers);
}

async function handleDays(request, env) {
  const origin = request.headers.get('Origin') || '';
  const headers = cors(origin, env.ALLOWED_ORIGIN);
  const blocked = originCheck(request, env, headers);
  if (blocked) return blocked;

  const url = new URL(request.url);
  const tz = url.searchParams.get('tz') || 'UTC';
  const currentDay = getDayNumberForTz(tz);

  const days = ROUNDS
    .filter(r => r.day < currentDay)
    .map(r => ({ day: r.day, difficulty: r.difficulty || null }))
    .sort((a, b) => b.day - a.day);

  return json({ currentDay, days }, 200, headers);
}

async function handleGuess(request, env) {
  const origin = request.headers.get('Origin') || '';
  const headers = cors(origin, env.ALLOWED_ORIGIN);
  const blocked = originCheck(request, env, headers);
  if (blocked) return blocked;

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const allowed = await checkRateLimit(env, ip, 60, 60 * 60 * 1000); // 60 guesses/hour/IP
  if (!allowed) return json({ error: 'rate limited, try again later' }, 429, headers);

  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'invalid json' }, 400, headers); }

  const tz = typeof body.tz === 'string' ? body.tz : 'UTC';
  const day = Number(body.day);
  if (!Number.isInteger(day) || day < 1) return json({ error: 'invalid day' }, 400, headers);

  const currentDay = getDayNumberForTz(tz);
  if (day > currentDay) return json({ error: 'not released yet' }, 403, headers);

  const round = findRoundByDay(day);
  if (!round) return json({ error: 'not found' }, 404, headers);

  const { box1Ok: team1Ok, box2Ok: team2Ok } = scoreTeamGuesses(body.team1, body.team2, round.team1, round.team2);
  const yearOk = norm(body.year) === norm(String(round.year));
  const tournamentOk = tournamentAnswers(round).some(t => norm(body.tournament) === norm(t));
  const allCorrect = team1Ok && team2Ok && yearOk && tournamentOk;

  return json({ team1Ok, team2Ok, yearOk, tournamentOk, allCorrect }, 200, headers);
}

async function handleAnswer(request, env) {
  const origin = request.headers.get('Origin') || '';
  const headers = cors(origin, env.ALLOWED_ORIGIN);
  const blocked = originCheck(request, env, headers);
  if (blocked) return blocked;

  const url = new URL(request.url);
  const tz = url.searchParams.get('tz') || 'UTC';
  const day = Number(url.searchParams.get('day'));
  if (!Number.isInteger(day) || day < 1) return json({ error: 'invalid day' }, 400, headers);

  const currentDay = getDayNumberForTz(tz);
  if (day > currentDay) return json({ error: 'not released yet' }, 403, headers);

  const round = findRoundByDay(day);
  if (!round) return json({ error: 'not found' }, 404, headers);

  return json({
    day: round.day,
    team1: round.team1,
    team2: round.team2,
    year: round.year,
    tournament: tournamentDisplay(round),
    revealImage: round.revealImage || round.image,
  }, 200, headers);
}

async function handleEvent(request, env) {
  const origin = request.headers.get('Origin') || '';
  const headers = cors(origin, env.ALLOWED_ORIGIN);
  const blocked = originCheck(request, env, headers);
  if (blocked) return blocked;

  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'invalid json' }, 400, headers); }

  const day = Number(body.day);
  if (!Number.isInteger(day) || day < 1 || day > 100000) {
    return json({ error: 'invalid day' }, 400, headers);
  }
  const difficulty = typeof body.difficulty === 'string' ? body.difficulty.slice(0, 40) : null;
  const isArchive = body.isArchive ? 1 : 0;
  const win = body.win ? 1 : 0;
  const gaveUp = body.gaveUp ? 1 : 0;
  let guessCount = Number.isInteger(body.guessCount) ? body.guessCount : null;
  if (guessCount !== null && (guessCount < 1 || guessCount > 6)) guessCount = null;
  let streak = Number.isInteger(body.streak) ? body.streak : null;
  if (isArchive || !win) streak = null;

  await env.DB.prepare(
    `INSERT INTO plays (day, difficulty, is_archive, win, gave_up, guess_count, streak)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(day, difficulty, isArchive, win, gaveUp, guessCount, streak).run();

  return json({ ok: true }, 200, headers);
}

async function handleStats(request, env) {
  const origin = request.headers.get('Origin') || '';
  const headers = cors(origin, null); // stats reads are token-gated, so CORS can stay open

  const url = new URL(request.url);
  const tokenFromQuery = url.searchParams.get('token');
  const authHeader = request.headers.get('Authorization') || '';
  const tokenFromHeader = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const token = tokenFromQuery || tokenFromHeader;

  if (!env.STATS_TOKEN || token !== env.STATS_TOKEN) {
    return json({ error: 'unauthorized' }, 401, headers);
  }

  const db = env.DB;

  const [{ results: overallRows }, { results: distRows }, { results: perDayRows }, { results: winGuessRows }, { results: streakRow }] =
    await Promise.all([
      db.prepare(
        `SELECT
           COUNT(*)                                   AS total_plays,
           SUM(win)                                    AS total_wins,
           SUM(gave_up)                                AS total_gave_up,
           SUM(CASE WHEN win = 0 AND gave_up = 0 THEN 1 ELSE 0 END) AS total_ran_out,
           AVG(CASE WHEN win = 1 THEN guess_count END) AS overall_avg_guesses
         FROM plays`
      ).all(),
      db.prepare(
        `SELECT guess_count, COUNT(*) AS cnt
         FROM plays WHERE win = 1 AND guess_count IS NOT NULL
         GROUP BY guess_count ORDER BY guess_count`
      ).all(),
      db.prepare(
        `SELECT day,
           COUNT(*)                                    AS plays,
           SUM(win)                                    AS wins,
           AVG(CASE WHEN win = 1 THEN guess_count END)  AS avg_guesses,
           MAX(difficulty)                             AS difficulty
         FROM plays GROUP BY day ORDER BY day`
      ).all(),
      db.prepare(
        `SELECT day, guess_count, COUNT(*) AS cnt
         FROM plays WHERE win = 1 AND guess_count IS NOT NULL
         GROUP BY day, guess_count ORDER BY day, cnt DESC, guess_count ASC`
      ).all(),
      db.prepare(`SELECT MAX(streak) AS max_streak FROM plays WHERE is_archive = 0 AND win = 1`).all(),
    ]);

  const modeByDay = {};
  for (const row of winGuessRows) {
    if (!(row.day in modeByDay)) modeByDay[row.day] = row.guess_count;
  }

  const distByDay = {};
  for (const row of winGuessRows) {
    if (!distByDay[row.day]) distByDay[row.day] = [0, 0, 0, 0, 0, 0];
    distByDay[row.day][row.guess_count - 1] += row.cnt;
  }

  const overall = overallRows[0] || {};
  const totalPlays = overall.total_plays || 0;
  const totalWins = overall.total_wins || 0;

  const guessDistribution = [0, 0, 0, 0, 0, 0];
  for (const row of distRows) guessDistribution[row.guess_count - 1] = row.cnt;

  const perDay = perDayRows.map(row => ({
    day: row.day,
    difficulty: row.difficulty,
    plays: row.plays,
    wins: row.wins,
    winRatePct: row.plays ? Math.round((row.wins / row.plays) * 1000) / 10 : 0,
    avgGuesses: row.avg_guesses !== null ? Math.round(row.avg_guesses * 100) / 100 : null,
    mostCommonGuessCount: modeByDay[row.day] ?? null,
    guessDistribution: distByDay[row.day] || [0, 0, 0, 0, 0, 0],
  }));

  return json({
    generatedAt: new Date().toISOString(),
    overall: {
      totalPlays,
      totalWins,
      totalLosses: totalPlays - totalWins,
      overallWinRatePct: totalPlays ? Math.round((totalWins / totalPlays) * 1000) / 10 : 0,
      overallAvgGuesses: overall.overall_avg_guesses !== null ? Math.round(overall.overall_avg_guesses * 100) / 100 : null,
      highestStreakEver: (streakRow[0] && streakRow[0].max_streak) || 0,
      gaveUpCount: overall.total_gave_up || 0,
      ranOutOfGuessesCount: overall.total_ran_out || 0,
      guessDistribution,
    },
    perDay,
  }, 200, headers);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: cors(request.headers.get('Origin') || '', env.ALLOWED_ORIGIN) });
    }
    if (url.pathname === '/api/puzzle' && request.method === 'GET') return handlePuzzle(request, env);
    if (url.pathname === '/api/days' && request.method === 'GET') return handleDays(request, env);
    if (url.pathname === '/api/guess' && request.method === 'POST') return handleGuess(request, env);
    if (url.pathname === '/api/answer' && request.method === 'GET') return handleAnswer(request, env);
    if (url.pathname === '/api/event' && request.method === 'POST') return handleEvent(request, env);
    if (url.pathname === '/api/stats' && request.method === 'GET') return handleStats(request, env);
    return json({ error: 'not found' }, 404);
  },
};
