// Word → emoji dictionary for the automatic clues. It knows words, never movies.
// One line per emoji: the emoji, then the words it can stand for ("_" joins a phrase).
// If a word is on several lines, the first line wins.
// "~" in front of a word marks a loose match: fine as a story clue, never used to spell a title.

const LINES = `
🚢 ship liner vessel cruise steamer voyage
🛳️ ~passenger
⛵ sailboat yacht sail sailor
🚤 boat speedboat
🛶 canoe raft
⚓ anchor navy naval harbor harbour port dock
🏴‍☠️ pirate
🧊 ice iceberg
❄️ snow winter frozen freeze cold blizzard frost avalanche
⛄ snowman
🌊 ocean sea wave flood tsunami underwater
🏊 swim swimmer swimming pool
🤿 dive diver
💧 water drop dam reservoir
😵‍💫 ~drown hypnosis
🏖️ beach seaside
🏝️ island castaway
🦈 shark
🐋 whale
🐬 dolphin
🐟 fish fisherman
🎣 fishing
🐙 octopus
🦑 squid
🦀 crab
🐠 clownfish aquarium reef
🧜‍♀️ mermaid
🐚 shell
🦖 dinosaur tyrannosaurus
🦕 fossil
🐊 crocodile alligator
🦎 lizard
🐍 snake serpent cobra python venom
🐉 dragon
🐢 turtle tortoise
🐸 frog
🦁 lion
🐯 tiger
🐆 leopard panther cheetah jaguar
🐺 wolf werewolf
🦊 fox
🐻 bear
🐼 panda
🐨 koala
🦍 gorilla ape
🐒 monkey chimpanzee
🐘 elephant
🦏 rhinoceros rhino
🦛 hippo
🦒 giraffe
🦓 zebra
🐎 horse stallion pony
🐂 bull ox buffalo
🐄 cow cattle
🐖 pig boar
🐑 sheep lamb
🐐 goat
🐪 camel desert
🦌 deer reindeer
🐇 rabbit bunny
🐀 rat
🐭 mouse
🐱 cat kitten
🐕 dog puppy
🐔 chicken hen
🐓 rooster cock cockfight
🦆 duck
🦅 eagle hawk falcon
🦉 owl
🦜 parrot
🐧 penguin
🐦 bird sparrow crow
🕊️ dove pigeon peace
🦚 peacock
🦢 swan
🦇 bat
🐝 bee
🦋 butterfly
🐜 ant
🪰 housefly insect
🦟 mosquito
🪳 cockroach
🕷️ spider
🕸️ web
🦂 scorpion
🐛 worm caterpillar
🐾 animal pet wildlife
🚀 rocket spaceship spacecraft space
🛸 ufo flying_saucer
👽 alien extraterrestrial
👨‍🚀 astronaut cosmonaut
🛰️ satellite
🌍 earth world global planet
🪐 galaxy universe
🌙 moon night midnight lunar
🌕 full_moon
⭐ star
🌠 comet asteroid meteor meteorite
☀️ sun sunlight summer
🌅 sunrise dawn sunset
🌧️ rain monsoon rainy
⛈️ storm thunderstorm hurricane
🌪️ tornado cyclone
⚡ lightning electricity electric thunder shock electrocute
🌈 rainbow
🌋 volcano lava eruption
🏔️ mountain peak climb himalaya
⛰️ hill cliff
🌳 tree forest wood
🌴 jungle tropical palm
🌵 cactus
🌹 rose
🌸 flower blossom
🌱 plant seed grow
🍀 clover luck lucky
🍄 mushroom
🌾 farm farmer field village crop agriculture villager rural
🌽 corn maize
🍎 apple
🍌 banana
🍊 orange
🍇 grape
🥔 potato
🧅 onion
🌶️ chilli pepper spice spicy
🍫 chocolate
🍬 candy sweet
🍩 donut
🍪 cookie biscuit
🎂 birthday cake
🍕 pizza
🍔 burger
🍜 noodle ramen
🍚 rice
🍛 curry
🥚 egg
🧀 cheese
🍞 bread bakery baker
🍯 honey
🍽️ dinner food meal restaurant lunch eat hotel_food
👨‍🍳 chef cook kitchen cooking
🍺 beer bar pub
🍾 champagne
🍷 wine
🥃 alcohol whiskey liquor drunk drunkard alcoholic drinking
☕ coffee cafe
🍵 tea
🥛 milk
🏠 house home apartment
🏚️ haunted_house abandoned_house mansion ruin
🏡 cottage neighborhood neighbour neighbor
🏰 castle palace fort fortress kingdom
🏙️ city skyscraper metropolis urban
🏢 building office company corporation corporate
🏭 factory mill industrial
🏥 hospital clinic
🏦 bank banker
🏨 hotel motel inn
🏪 shop store grocery
🏬 mall
🏫 school classroom
🎓 college university graduate student campus graduation
👩‍🏫 teacher professor lecturer
🛕 temple hindu
⛪ church priest
🕌 mosque
🙏 pray prayer god worship devotee blessing faith
🕉️ lord_shiva spiritual saint
😇 angel heaven
😈 devil demon satan evil hell
👹 ogre
👺 goblin
👻 ghost spirit haunt haunted poltergeist paranormal
🧛 vampire dracula
🧟 zombie undead
🧙‍♂️ wizard magician sorcerer
🧙‍♀️ witch witchcraft
🪄 magic magical spell wand
🧚 fairy
🧞 genie wish
🧝 elf
🦄 unicorn
👾 monster creature beast
🤖 robot android cyborg machine
💻 computer hacker hack software programmer internet
📱 phone cell mobile
☎️ telephone
📞 call phone_call
📧 email
✉️ letter mail postman
📺 television
📻 radio
📷 camera photograph photo photographer photographer
🎥 filmmaker footage documentary cinema shooting_film
🎬 director producer
🌟 fame famous celebrity superstar
📰 newspaper reporter journalist article headline
🎤 singer sing song concert microphone
🎵 music musical musician melody composer
🎸 guitar band rock
🎹 piano pianist
🎻 violin violinist
🥁 drum drummer
🎷 jazz saxophone
💃 dance dancer dancing
🩰 ballet ballerina
🎭 theater theatre actor actress stage play_actor drama audition
🎨 paint painter artist painting
🖼️ portrait
📖 book novel read reader library
📓 diary notebook journal
✍️ write writer author poet poem
🗺️ map expedition explorer
🧭 compass
💎 diamond jewel gem necklace jewellery jewelry
💍 ring engagement engage propose proposal fiance fiancee fiancée engaged
💒 wedding marriage marry married ~elope
👰 bride
🤵 groom bridegroom
💔 breakup heartbroken divorce heartbreak divorced separate estranged
❤️ love romance romantic lover beloved
💕 fall_love girlfriend boyfriend couple
😘 kiss
🌹 ~valentine
🤰 pregnant pregnancy
👶 baby infant newborn birth
👦 boy
👧 girl
👫 friend friendship
👬 brother twin sibling
👭 sister
👨‍👦 father son dad
👩‍👦 mother mom
👨‍👩‍👧 family parent daughter
👴 grandfather old_man elderly aging
👵 grandmother old_woman
🧒 child kid childhood
👩 woman lady
👑 king queen crown throne royal emperor prince ruler reign dynasty
👸 princess
🤴 ~heir
⚔️ sword battle warrior duel knight war_battle samurai
🛡️ shield protect protector guard bodyguard
🏹 bow arrow archer
🪓 axe
🔪 knife murder stab killer murderer serial_killer slaughter butcher
🗡️ dagger assassin assassination
🔫 gun shoot pistol gunman shootout gunfight rifle firearm
💣 bomb terrorist explosive terrorism
💥 explosion explode blast destroy destruction
🚬 cigarette smoke
💊 drug pill medicine cocaine narcotic
💉 syringe injection inject vaccine
☠️ poison poisonous
⚰️ funeral coffin corpse dead_body burial
🪦 grave graveyard cemetery bury tomb
💀 death skull skeleton kill die dead
🩸 blood bloody
🤕 injure injury injured accident_injury wound beat
🦽 wheelchair paralyze paralyzed disabled
🧠 memory brain mind amnesia psychiatrist mental psychological
😴 sleep dream coma asleep nightmare
🌀 ~illusion ~confuse
👁️ eye vision
🙈 blind
🧏 deaf
🤐 secret silence silent mute
🤥 lie liar pretend deceive
🎭 ~disguise ~impersonate
🥸 disguise impersonate impostor imposter
🧬 dna gene genetic clone mutation mutant
🧪 experiment laboratory chemical serum formula
👨‍🔬 scientist
🔬 research researcher
🦠 virus epidemic pandemic infection infected disease
👨‍⚕️ doctor surgeon surgery
👩‍⚕️ nurse
♋ cancer tumor
⚖️ court lawyer trial judge justice advocate legal
👮 police police_officer cop policeman officer inspector constable
🚓 patrol police_car
🚨 arrest crime criminal emergency
🕵️ detective investigate investigation spy agent undercover clue sleuth
🔎 search missing find disappearance
⛓️ prison jail prisoner convict inmate imprison imprisoned captive slave slavery
🏃 escape run runaway flee chase
🦹 villain gangster gang gangs mafia henchman goon underworld don thug
👨 man
🕴️ mob mobster businessman tycoon
🥷 ninja thief robber robbery steal heist burglar rob theft
💰 money ransom rich wealthy wealth fortune cash billionaire millionaire
💸 debt loan bankrupt bribe
🪙 coin gold treasure
💼 job business boss employee briefcase
🤝 deal agreement partner alliance
🗳️ election politician politics minister political chief_minister vote mla
🏛️ government president parliament senator rome roman
🇺🇸 american president_united
📜 will document scroll contract ancient
🔥 fire burn flame arson burning
🚒 firefighter fireman
🪖 soldier army military war troop regiment battalion lieutenant
🎖️ captain major medal commander sergeant colonel
✈️ plane airplane aircraft flight airport flying airline
🧑‍✈️ pilot
🚁 helicopter
🪂 parachute
🚂 train railway locomotive
🚇 subway metro
🚌 bus
🚕 taxi cab
🚗 car vehicle driver drive
🏎️ race racing racer race_car
🏍️ motorcycle bike motorbike biker
🚲 bicycle
🚚 truck lorry smuggle smuggler smuggling
🛣️ road highway road_trip journey travel trip
🚧 construction
🧳 luggage suitcase tourist vacation holiday
🚦 traffic
💢 fight brawl rivalry enemy clash
👊 punch revenge vengeance avenge
🥊 boxing boxer
🤼 wrestle wrestling wrestler
🥋 karate martial_art kung_fu judo
🏏 cricket cricketer
⚽ football soccer footballer
🏀 basketball
⚾ baseball
🏒 hockey
🎾 tennis
🏸 badminton
🏐 volleyball
🏈 quarterback
⛳ golf
🎳 bowling
♟️ chess
🏋️ gym weightlifting
🏇 jockey
🛹 skateboard
🏄 surf surfer
⛷️ ski skiing
🏆 championship tournament win trophy champion competition contest winner victory
🎯 target sniper hunter hunt mission
🎲 gamble gambler board_game dice gambling bet game
🃏 joker poker card
🎰 casino
🎮 video_game virtual gamer
🧩 puzzle riddle
🎁 gift present
🧸 toy
🪆 doll
🪀 ~toymaker
🤡 clown
🎪 circus carnival
🎡 fair amusement_park
🎢 theme_park
🎈 balloon
🎉 party celebrate celebration festival
🎆 firework diwali
🎨 ~holi
🎄 christmas
🎅 santa
🎃 halloween pumpkin
🦸 superhero hero superpower power
🕶️ cool sunglasses
🎩 hat ~gentleman
👠 shoe heel
👗 dress fashion model designer
🥻 saree sari
🧵 tailor
💄 makeup beauty beautiful
💇 hair barber
🪞 mirror
🪑 chair
🛏️ bed bedroom
🚪 door
🪟 window
🔑 key
🔒 lock lock_up trap trapped
📦 box package
🕯️ candle
🔔 bell
⏰ clock alarm
⏳ time time_travel future past
📅 day
🗓️ year ~anniversary
🔴 red
🔵 blue
🟢 green
⚫ black dark darkness
⚪ white
🟡 yellow
🟣 purple
🩷 pink
🥇 first gold_medal
🔝 top
⬇️ below
⬆️ rise
💡 idea invent inventor invention
🔧 mechanic repair engineer engineering
🪚 chainsaw saw
🔨 hammer carpenter
⛏️ mine miner mining dig
🛢️ oil
☢️ nuclear radiation radioactive atomic
🪤 mousetrap
🗿 statue idol
🏺 archaeologist artifact
🔮 fortune_teller prophecy predict curse cursed
👣 tribe tribal footprint
🤠 cowboy sheriff outlaw western bandit dacoit
🏜️ dune
🪶 feather
🦴 bone
🦷 tooth dentist
👅 tongue
👃 nose
👂 ear
🫀 heart
💪 strong strength powerful
🧑‍💼 manager
🧹 maid servant housekeeper cleaner
🧺 laundry
🗑️ garbage
🚽 toilet
🛀 bath
😂 joke comedian prank comic humour humor fun
😭 cry sad sorrow tear grief
😡 angry anger rage furious
😱 fear terror scream scare horror frighten terrify
🤯 crazy
🤪 idiot fool foolish
🥶 ~hypothermia
🤢 ~sick
🥰 affection
😍 attract
🤫 affair secretly
💋 seduce mistress prostitute
🙅 refuse reject
🚩 communist revolution rebel rebellion protest revolutionary
✊ union strike worker labour labor
🇮🇳 india indian
🇵🇰 pakistan pakistani
🇫🇷 france french paris
🇬🇧 england british london english
🇩🇪 germany german nazi berlin
🇮🇹 italy italian
🇷🇺 russia russian soviet
🇨🇳 china chinese beijing
🇯🇵 japan japanese tokyo
🇪🇸 spain spanish
🇲🇽 mexico mexican
🇧🇷 brazil brazilian
🇦🇺 australia australian
🇪🇬 egypt egyptian pyramid
🇬🇷 greece greek
🇨🇭 switzerland swiss
🇹🇭 thailand thai bangkok
🇲🇾 malaysia
🇸🇬 singapore
🇦🇪 dubai
🇻🇳 vietnam
🇰🇷 korea korean
🇱🇰 sri_lanka
🇦🇫 afghanistan
🇮🇷 iran
🇮🇶 iraq
🗽 new_york new_york_city manhattan
🌉 san_francisco bridge
`;

export const WORDS = new Map();
for (const line of LINES.trim().split('\n')) {
  const [e, ...ws] = line.trim().split(/\s+/);
  for (const raw of ws) {
    const loose = raw[0] === '~';
    const w = raw.replace(/^~/, '').replace(/_/g, ' ');
    if (!WORDS.has(w)) WORDS.set(w, { e, loose });
  }
}

/** Words that are fine in a title but say little about a story: they count for less there. */
export const WEAK = new Set('door window chair box package first top rise below idea wish grow drop job boss company office road journey travel trip home house apartment call phone letter present gift future past day year water work worker time world star red blue green black white yellow man woman lady boy girl child kid kill die dead death fight attack power hero new_york_city building family parent friend protect search find truth game party celebrate celebration food meal eat city plant bed hair eye head call business deal secret reveal lie cry cool attract research researcher read article play_actor universe special'.split(' ').map((w) => w.replace(/_/g, ' ')));

const DIGIT = ['0️⃣', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];
const COUNT = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', hundred: '100' };
/** "3" or "three" → 3️⃣ */
export function numberEmoji(w) {
  const n = COUNT[w] || (/^\d{1,4}$/.test(w) ? w : '');
  return [...n].map((d) => DIGIT[d]).join('');
}
