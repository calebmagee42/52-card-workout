// The Deck: card data from the rulebook.
// Each suit card: [name, percent of baseline, label type]
// Label types: reps, side, steps, sec, secSide, hand, arm, leg, wt, armWt, secWt
const SUITS = {
  U: { name: 'Upper Body', symbol: '▲', color: '#B5432F', base: 'push', benchmark: 'Standard push-ups',
    cards: [
      ['Incline Push-Up', 100, 'reps'], ['Shoulder Taps', 90, 'side'], ['Plank Reach-Outs', 85, 'side'],
      ['Lateral Plank Walk', 75, 'steps'], ['Push-Up Negatives', 65, 'reps'], ['Standard Push-Up', 60, 'reps'],
      ['Wide Push-Up', 50, 'reps'], ['Staggered Push-Up', 45, 'reps'], ['Decline Push-Up', 40, 'reps'],
      ['T Push-Up', 30, 'side'] ] },
  C: { name: 'Core', symbol: '●', color: '#C99A1E', base: 'sit', benchmark: 'Sit-ups',
    cards: [
      ['Crunches', 100, 'reps'], ['Glute Bridge March', 50, 'side'], ['Russian Twist', 50, 'side'],
      ['Forearm Plank', 150, 'sec'], ['Bicycle Crunch', 50, 'side'], ['Toe-Touch Crunches', 60, 'reps'],
      ['Slow Mountain Climbers', 40, 'side'], ['Flutter Kicks', 40, 'side'], ['Side Plank', 75, 'secSide'],
      ['Lying Leg Raises', 35, 'reps'] ] },
  L: { name: 'Lower Body', symbol: '◆', color: '#2E8B57', base: 'bridge', benchmark: 'Glute bridges',
    cards: [
      ['Side-Lying Leg Raise', 75, 'side'], ['Fire Hydrants', 60, 'side'], ['Donkey Kicks', 55, 'side'],
      ['Glute Bridge', 100, 'reps'], ['Lateral Lunge', 35, 'side'], ['Hip Thrust', 75, 'reps'],
      ['Curtsy Lunge', 30, 'side'], ['Single-Leg Glute Bridge', 25, 'side'], ['Single-Leg Hip Thrust', 20, 'side'],
      ['Skater Squat', 15, 'side'] ] },
  A: { name: 'Arms', symbol: '✚', color: '#2F6DB5', base: 'curl', benchmark: 'Dumbbell curls',
    cards: [
      ['Grip Trainer Squeezes', 125, 'hand'], ["Farmer's Hold", 400, 'secWt'], ['Hammer Curl', 90, 'wt'],
      ['Dumbbell Curl', 85, 'wt'], ['Overhead Triceps Extension', 80, 'wt'], ['Concentration Curl', 70, 'armWt'],
      ['Zottman Curl', 60, 'wt'], ['Floor Skull Crusher', 50, 'wt'], ['Triceps Kickback', 40, 'armWt'],
      ['Diamond Push-Up', 35, 'reps'] ] },
  G: { name: 'Legs', symbol: '■', color: '#6B4A8A', base: 'squat', benchmark: 'Bodyweight squats',
    cards: [
      ['Calf Raise', 125, 'reps'], ['Bodyweight Squat', 100, 'reps'], ['Sumo Squat', 90, 'reps'],
      ['Wall Sit', 150, 'sec'], ['Step-Up', 40, 'leg'], ['Reverse Lunge', 35, 'leg'],
      ['Single-Leg Calf Raise', 50, 'leg'], ['Dumbbell Romanian Deadlift', 45, 'wt'], ['Hamstring Walkouts', 25, 'reps'],
      ['Bulgarian Split Squat', 20, 'leg'] ] },
};

const WILDCARDS = {
  W1: { name: 'Full-Body Finisher', points: 15 },
  W2: { name: 'Double Down', points: 0 },
};

// Baseline test fields, in the order they're asked.
const BASELINE_FIELDS = [
  { key: 'push', label: 'Standard push-ups', suit: 'U', hint: 'Hips level, lower to about a fist off the floor.' },
  { key: 'sit', label: 'Sit-ups', suit: 'C', hint: 'Traditional sit-ups. 1 sit-up = 1 second on timed holds.' },
  { key: 'bridge', label: 'Glute bridges', suit: 'L', hint: 'One max set with good form.' },
  { key: 'curl', label: 'Dumbbell curls', suit: 'A', hint: 'At the weight you prefer. Every dumbbell card uses this weight until your next test.' },
  { key: 'lb', label: 'Curl weight (lb)', suit: 'A', hint: 'Every dumbbell card uses this weight until next week.' },
  { key: 'squat', label: 'Bodyweight squats', suit: 'G', hint: '1 squat = 1 second on the wall sit.' },
];

// The Classic: every card in a suit is that suit's benchmark move, reps = card number.
const CLASSIC = {
  U: 'Push-Ups', C: 'Sit-Ups', L: 'Glute Bridges', A: 'Bicep Curls', G: 'Bodyweight Squats',
};
const MODES = {
  deck: { name: 'The Deck', blurb: 'Five suits of 10 different exercises. Reps scale to your weekly baseline test.' },
  classic: { name: 'The Classic', blurb: 'One move per suit. The number on the card is your reps. No baseline test needed.' },
  pyramid: { name: 'The Pyramid', blurb: 'Climb up to the peak, then back down. Rest between rounds.' },
};
// The rules summary behind the Rules button on the Shuffled screen. Fixed text: it doesn't change with per-workout settings.
const RULES = {
  deck: [
    'Flip a card and do the exercise. Your reps are derived from your baseline values.',
    "Points = the card's number. Streaks, Runs and Suit Runs earn bonuses.",
    'Skip once and you get 0 points and the card goes to the bottom. Skip twice in a row and you lose points.',
    'Wildcards: the Finisher (Burpees, 15 pts) and Double Down (Doubles the next card).',
    "Finish all 52 cards with no skips for a +50 clean deck bonus. Half and Quick decks don't earn it.",
    'Modifiers: Fatigue makes cards harder as you go, Beat the Clock races a timer. Both earn special card backs.',
  ],
  classic: [
    "Each card will feature the suit's applicable baseline exercise (push-up, sit-up, glute bridge, curl, squat).",
    "Reps = the card's number. No baseline needed. Rep intensity picks ½, 1 or 2 sets of each card.",
    'Scoring, skips and wildcards work the same as The Deck. The Finisher is 10 Burpees.',
    'Fatigue adds +1 rep per level. Clean deck +50 for all 52 with no skips.',
  ],
  pyramid: [
    'Build your Pyramid: pick 1 to 5 peaks and a peak size (7 to 10). Every peak is the same size.',
    'Climb each peak from card 1 up to the top card, then back down to 1. One card per step.',
    'Suited: you pick a suit for each peak. Mixed: every step is a random suit. Monster: one peak of 10 where every step is that card from all five suits.',
    'Burpees wait at the top of one random peak. You find out which one when you get there.',
    "Points = the card's number. No streak or +50 bonus, but a clean climb (3+ peaks with no skips, or the Monster) earns a clean card back. A skipped card is worth 0 and is gone.",
    'Fatigue doubles the top card of every peak. Beat the Clock still earns its time bonus.',
  ],
};
