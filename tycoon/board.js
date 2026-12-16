// Tycoon Town board data: 40 spaces, 8 colour sets, 4 stations, 2 utilities and two card decks.
// Prices, rents and house costs follow the standard property-trading rules; the town,
// street names, cards and art are our own.

export const GROUPS = {
  brown: { name: 'Old Town', color: '#8b5a3c', house: 50 },
  sky: { name: 'Kite Quarter', color: '#7cc8f0', house: 50 },
  pink: { name: 'Bazaar', color: '#e0559b', house: 100 },
  orange: { name: 'Temple Side', color: '#f08a24', house: 100 },
  red: { name: 'Film City', color: '#e03a3a', house: 150 },
  yellow: { name: 'Tech Belt', color: '#f2c81d', house: 150 },
  green: { name: 'Lakeside', color: '#22a35a', house: 200 },
  blue: { name: 'Skyline', color: '#2c4fd6', house: 200 },
  station: { name: 'Stations', color: '#3a3f4a' },
  utility: { name: 'Utilities', color: '#8a96a8' },
};

const st = (name, icon, group, price, rent) => ({ type: 'street', name, icon, group, price, rent });
const rail = (name, icon) => ({ type: 'station', name, icon, group: 'station', price: 200 });
const util = (name, icon) => ({ type: 'utility', name, icon, group: 'utility', price: 150 });

export const SPACES = [
  { type: 'start', name: 'Start', icon: '🏁' },
  st('Chai Gali', '☕', 'brown', 60, [2, 10, 30, 90, 160, 250]),
  { type: 'fund', name: 'Town Fund', icon: '💰' },
  st('Pottery Row', '🏺', 'brown', 60, [4, 20, 60, 180, 320, 450]),
  { type: 'tax', name: 'Income Tax', icon: '🧾', amount: 200 },
  rail('Bus Depot', '🚌'),
  st('Kite Street', '🪁', 'sky', 100, [6, 30, 90, 270, 400, 550]),
  { type: 'surprise', name: 'Surprise', icon: '❓' },
  st('Mango Grove', '🥭', 'sky', 100, [6, 30, 90, 270, 400, 550]),
  st('Lassi Lane', '🥛', 'sky', 120, [8, 40, 100, 300, 450, 600]),
  { type: 'jail', name: 'Lockup', icon: '🔒' },
  st('Spice Market', '🌶️', 'pink', 140, [10, 50, 150, 450, 625, 750]),
  util('Power Grid', '⚡'),
  st('Cinema Square', '🎬', 'pink', 140, [10, 50, 150, 450, 625, 750]),
  st('Bangle Bazaar', '💍', 'pink', 160, [12, 60, 180, 500, 700, 900]),
  rail('Rail Junction', '🚆'),
  st('Temple Street', '🛕', 'orange', 180, [14, 70, 200, 550, 750, 950]),
  { type: 'fund', name: 'Town Fund', icon: '💰' },
  st('Lotus Park', '🪷', 'orange', 180, [14, 70, 200, 550, 750, 950]),
  st('River Ghat', '🛶', 'orange', 200, [16, 80, 220, 600, 800, 1000]),
  { type: 'park', name: 'Chill Zone', icon: '🌴' },
  st('Studio Lane', '🎥', 'red', 220, [18, 90, 250, 700, 875, 1050]),
  { type: 'surprise', name: 'Surprise', icon: '❓' },
  st('Cricket Ground', '🏏', 'red', 220, [18, 90, 250, 700, 875, 1050]),
  st('Festival Plaza', '🪔', 'red', 240, [20, 100, 300, 750, 925, 1100]),
  rail('Airport', '✈️'),
  st('Tech Park', '💻', 'yellow', 260, [22, 110, 330, 800, 975, 1150]),
  st('Startup Hub', '🚀', 'yellow', 260, [22, 110, 330, 800, 975, 1150]),
  util('Water Board', '🚰'),
  st('Metro Mall', '🛍️', 'yellow', 280, [24, 120, 360, 850, 1025, 1200]),
  { type: 'gotojail', name: 'Go to Lockup', icon: '🚓' },
  st('Lakeview Towers', '🏙️', 'green', 300, [26, 130, 390, 900, 1100, 1275]),
  st('Palace Gardens', '🏰', 'green', 300, [26, 130, 390, 900, 1100, 1275]),
  { type: 'fund', name: 'Town Fund', icon: '💰' },
  st('Hilltop Heights', '⛰️', 'green', 320, [28, 150, 450, 1000, 1200, 1400]),
  rail('Sea Port', '⚓'),
  { type: 'surprise', name: 'Surprise', icon: '❓' },
  st('Sky Villas', '🌇', 'blue', 350, [35, 175, 500, 1100, 1300, 1500]),
  { type: 'tax', name: 'Luxury Tax', icon: '👜', amount: 100 },
  st('Diamond Bay', '💎', 'blue', 400, [50, 200, 600, 1400, 1700, 2000]),
].map((s, i) => ({ ...s, i }));

export const JAIL = 10;
export const GROUP_SPACES = {};
for (const s of SPACES) if (s.group) (GROUP_SPACES[s.group] ||= []).push(s.i);
export const PROPS = SPACES.filter((s) => s.price).map((s) => s.i);
export const STATIONS = GROUP_SPACES.station;
export const UTILITIES = GROUP_SPACES.utility;

// Card effects: a verb and numbers.
//   gain N, pay N, goto SPACE, back N, jail, jailfree, repairs HOUSE HOTEL,
//   payeach N, collecteach N, nearest station|utility
export const DECKS = {
  surprise: {
    name: 'Surprise',
    cards: [
      ['Your short film goes viral. Take the express to Start and collect ₹200.', 'goto 0'],
      ['The crowd at Festival Plaza wants you. Head there now.', 'goto 24'],
      ['A dream flat came up at Diamond Bay. Go and see it.', 'goto 39'],
      ['Shopping trip! Go to Spice Market.', 'goto 11'],
      ['Catch the next bus out of the Bus Depot. Go there now.', 'goto 5'],
      ['Rush to the nearest station. If someone owns it, pay them double rent.', 'nearest station'],
      ['Running late! Rush to the nearest station. If someone owns it, pay them double rent.', 'nearest station'],
      ['Head to the nearest utility. If someone owns it, roll and pay them 10 times the roll.', 'nearest utility'],
      ['Your stocks paid a dividend. Collect ₹50.', 'gain 50'],
      ['Your friend the inspector owes you one. Leave Lockup free: keep this card until you need it.', 'jailfree'],
      ['Forgot your phone! Go back 3 spaces.', 'back 3'],
      ['Caught jumping the signal. Go straight to Lockup. Do not pass Start.', 'jail'],
      ['Monsoon damage to your buildings. Pay ₹25 per house and ₹100 per hotel.', 'repairs 25 100'],
      ['Parking ticket. Pay ₹15.', 'pay 15'],
      ['You were voted head of the housing society. Pay every player ₹50.', 'payeach 50'],
      ['Your home loan came through at a better rate. Collect ₹150.', 'gain 150'],
    ],
  },
  fund: {
    name: 'Town Fund',
    cards: [
      ['A lucky auto ride gets you to Start. Collect ₹200.', 'goto 0'],
      ['The bank made a mistake in your favour. Collect ₹200.', 'gain 200'],
      ['Dentist visit. Pay ₹50.', 'pay 50'],
      ['You sold some old gold. Collect ₹50.', 'gain 50'],
      ['Your cousin knows a good lawyer. Leave Lockup free: keep this card until you need it.', 'jailfree'],
      ['Tax raid! Go straight to Lockup. Do not pass Start.', 'jail'],
      ['Your festival savings scheme matures. Collect ₹100.', 'gain 100'],
      ['Tax refund. Collect ₹20.', 'gain 20'],
      ["It's your birthday! Every player gives you ₹10.", 'collecteach 10'],
      ['Your insurance policy matures. Collect ₹100.', 'gain 100'],
      ['Hospital bill. Pay ₹100.', 'pay 100'],
      ['School fees are due. Pay ₹50.', 'pay 50'],
      ['You helped a neighbour with their tax forms. Collect ₹25.', 'gain 25'],
      ['Road works on your street. Pay ₹40 per house and ₹115 per hotel.', 'repairs 40 115'],
      ['Second prize at the rangoli contest. Collect ₹10.', 'gain 10'],
      ['A great-aunt left you some money. Collect ₹100.', 'gain 100'],
    ],
  },
};
