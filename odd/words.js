// Word pairs for Odd One Out. Each pair is two close but different things.
// Most players get the first word, the odd one out gets the second (or no word).
// After each word come one-word clues that fit it; bots use them, and they help bots rate.
// Line format: "Word: clue, clue, clue | Other word: clue, clue, clue"

const RAW = {
  food: { name: 'Food', icon: '🍛', pairs: `
Biryani: rice, dum, Hyderabad, spicy, raita, saffron, layers, mutton | Pulao: rice, peas, mild, ghee, cumin, vegetables, lunch, cooker
Dosa: crispy, batter, chutney, sambar, tawa, breakfast, roll, masala | Uttapam: thick, onion, batter, tawa, toppings, breakfast, soft, tomato
Idli: steamed, soft, sambar, breakfast, fluffy, chutney, round, white | Dhokla: steamed, yellow, Gujarat, spongy, gram, mustard, tangy, snack
Samosa: triangle, fried, potato, crispy, chai, snack, chutney, pastry | Kachori: round, fried, dal, flaky, spicy, snack, Rajasthan, puffy
Pizza: cheese, slice, crust, oven, Italy, toppings, pepperoni, delivery | Burger: bun, patty, fries, cheese, fastfood, lettuce, grill, juicy
Tea: chai, milk, cup, leaves, morning, ginger, kettle, cutting | Coffee: beans, filter, caffeine, espresso, morning, bitter, mug, cafe
Ice cream: cone, cold, scoop, vanilla, summer, sweet, melt, sundae | Kulfi: stick, frozen, pista, matka, malai, summer, Indian, cardamom
Gulab jamun: syrup, sweet, round, brown, fried, khoya, festival, warm | Rasgulla: syrup, sweet, round, white, spongy, Bengal, chhena, juicy
Pani puri: crispy, tangy, water, street, tamarind, mint, stall, round | Bhel puri: puffed, tangy, street, chutney, onion, crunchy, beach, sev
Noodles: chopsticks, soy, Chinese, slurp, Maggi, spicy, bowl, hakka | Pasta: Italian, sauce, penne, cheese, fork, tomato, macaroni, white
Chapati: wheat, round, roll, soft, tawa, dough, dinner, ghee | Paratha: stuffed, butter, aloo, flaky, breakfast, tawa, layers, curd
Mango: yellow, summer, king, juicy, Alphonso, pickle, sweet, aamras | Papaya: orange, seeds, soft, breakfast, healthy, sweet, green, tropical
Lassi: curd, sweet, Punjab, glass, cold, creamy, summer, malai | Buttermilk: curd, salty, cold, thin, summer, chaas, cumin, digestion
Momos: steamed, dumpling, chutney, spicy, Nepal, street, wrapped, soft | Spring rolls: fried, crispy, cabbage, Chinese, roll, starter, sauce, golden
`},
  animals: { name: 'Animals', icon: '🐾', pairs: `
Lion: king, mane, roar, jungle, pride, Simba, Africa, hunter | Tiger: stripes, orange, roar, jungle, India, Sundarbans, hunter, national
Dog: bark, loyal, pet, bone, tail, walk, puppy, fetch | Wolf: howl, pack, forest, moon, wild, grey, hunter, fangs
Elephant: trunk, tusks, huge, ears, grey, herd, memory, Ganesha | Rhino: horn, grey, thick, skin, charge, Assam, huge, armour
Horse: gallop, saddle, race, mane, hooves, stable, rider, neigh | Donkey: carry, ears, bray, stubborn, load, slow, grey, village
Crocodile: teeth, river, swamp, scales, jaws, tears, reptile, long | Lizard: wall, small, tail, insects, reptile, house, crawl, gecko
Eagle: sky, talons, soar, sharp, prey, wings, nest, America | Owl: night, hoot, wise, eyes, tree, nocturnal, Hogwarts, mice
Dolphin: smart, ocean, jump, friendly, whistle, fins, splash, show | Shark: teeth, ocean, fin, Jaws, danger, hunter, blood, fast
Butterfly: wings, colors, flowers, caterpillar, garden, flutter, pretty, nectar | Moth: night, light, wings, brown, lamp, fuzzy, dusty, cocoon
Camel: desert, hump, sand, Rajasthan, thirst, ride, Dubai, caravan | Giraffe: tall, neck, spots, Africa, leaves, legs, zoo, savanna
Cat: meow, pet, whiskers, milk, purr, lazy, kitten, claws | Rabbit: hop, ears, carrot, fluffy, bunny, pet, fast, burrow
Peacock: feathers, dance, blue, rain, national, colorful, tail, beautiful | Parrot: green, talk, beak, cage, red, mimic, chilli, pet
Monkey: banana, tree, jump, tail, naughty, Hanuman, mischief, temple | Gorilla: huge, strong, chest, jungle, silverback, Africa, King, ape
`},
  places: { name: 'Places', icon: '🗺️', pairs: `
Beach: sand, waves, sun, swim, shells, Goa, holiday, umbrella | Desert: sand, hot, camel, dry, dunes, cactus, Sahara, thirst
Hospital: doctor, nurse, bed, medicine, ambulance, patient, injection, ward | Pharmacy: medicine, tablets, counter, prescription, chemist, bottles, syrup, cough
School: teacher, class, books, exam, bell, uniform, homework, bench | College: campus, lecture, degree, hostel, canteen, fest, semester, freedom
Airport: flight, plane, runway, passport, luggage, security, terminal, boarding | Railway station: train, platform, ticket, coolie, chai, track, delay, whistle
Cinema: screen, popcorn, tickets, seats, dark, film, interval, trailer | Theatre: stage, actors, curtain, play, drama, audience, live, applause
Temple: god, prayer, bell, prasad, priest, shoes, flowers, aarti | Church: prayer, Jesus, candles, Sunday, choir, bells, cross, wedding
Mall: shopping, escalator, food, brands, sale, cinema, weekend, parking | Market: vegetables, bargain, crowd, stalls, noise, fresh, vendors, Sunday
Mountain: peak, snow, climb, high, trek, cold, Himalaya, cliff | Hill: small, green, climb, slope, station, Ooty, picnic, trek
Library: books, silence, read, shelves, borrow, quiet, librarian, cards | Bookstore: books, buy, shelves, new, novels, bestseller, cashier, browse
Goa: beach, party, Portuguese, cashew, feni, holiday, churches, sunset | Kerala: backwaters, coconut, houseboat, Ayurveda, green, Onam, monsoon, spices
Paris: Eiffel, romance, France, croissant, Louvre, fashion, Seine, art | London: BigBen, rain, Thames, royal, bus, tea, Queen, Bridge
Zoo: animals, cages, tickets, lion, keeper, visit, children, enclosure | Circus: tent, clown, juggler, ringmaster, acrobat, trapeze, show, elephant
`},
  telugu: { name: 'Telugu movies', icon: '🎞️', pairs: `
Baahubali: Prabhas, Rajamouli, Kattappa, Mahishmati, waterfall, Sivagami, Devasena, epic | Magadheera: RamCharan, Rajamouli, reincarnation, horse, Udaygarh, Kajal, sword, sand
Pushpa: AlluArjun, sandalwood, Srivalli, smuggling, beard, shoulder, Fahadh, Sukumar | Rangasthalam: RamCharan, village, deaf, Sukumar, Samantha, president, Chittibabu, rural
Pokiri: MaheshBabu, police, undercover, Puri, Ileana, Mumbai, gangster, twist | Athadu: MaheshBabu, Trivikram, assassin, Trisha, Nandu, village, train, cool
RRR: NTR, RamCharan, Rajamouli, Naatu, friendship, British, tiger, Oscar | Eega: housefly, Rajamouli, Sudeep, Nani, Samantha, revenge, reincarnation, micro
Arjun Reddy: VijayDeverakonda, beard, medical, angry, love, Shalini, surgeon, bullet | Geetha Govindam: VijayDeverakonda, Rashmika, bus, sister, lecturer, Inkem, cute, romance
Gabbar Singh: PawanKalyan, police, Shruti, remake, Dabangg, comedy, antakshari, cop | Attarintiki Daredi: PawanKalyan, aunt, Trivikram, Samantha, family, Milan, bride, Pawan
Jersey: Nani, cricket, father, comeback, jersey, Ranji, emotional, Gowtam | Hi Nanna: Nani, daughter, father, Mrunal, Mumbai, emotional, photographer, love
Mahanati: Savitri, Keerthy, biopic, actress, Dulquer, classic, Gemini, Nag | Sita Ramam: Dulquer, Mrunal, letter, soldier, Kashmir, Rashmika, love, Ram
Salaar: Prabhas, Prashanth, Khansaar, friendship, violence, Prithviraj, dark, ceasefire, Shruti | Saaho: Prabhas, Shraddha, heist, action, Mumbai, black, box, chase
Ala Vaikunthapurramuloo: AlluArjun, Trivikram, swap, Pooja, family, Samajavaragamana, office | Sarrainodu: AlluArjun, Boyapati, mass, Rakul, action, army, lawyer, villain
Kalki 2898 AD: Prabhas, future, Ashwatthama, Amitabh, Deepika, Bujji, Kasi, Complex | Adipurush: Prabhas, Ramayana, Raghava, Kriti, VFX, Lanka, Saif, controversy
`},
  hindi: { name: 'Hindi movies', icon: '🎥', pairs: `
Sholay: Gabbar, Jai, Veeru, Basanti, Ramgarh, Thakur, coin, classic | Deewaar: Amitabh, mother, brothers, police, smuggler, Vijay, angry, Shashi
3 Idiots: Aamir, engineering, Rancho, Virus, Ladakh, Chatur, aalizzwell, college | Taare Zameen Par: Aamir, dyslexia, Ishaan, teacher, painting, boarding, child, emotional
Dangal: Aamir, wrestling, daughters, Haryana, Geeta, medal, father, Babita | Sultan: Salman, wrestling, Haryana, Anushka, comeback, MMA, Rewari, ring
Dilwale Dulhania Le Jayenge: SRK, Kajol, train, Europe, mustard, Punjab, Raj, Simran | Kuch Kuch Hota Hai: SRK, Kajol, college, friendship, Anjali, Rahul, basketball, summer
Hera Pheri: Raju, Shyam, Baburao, comedy, ransom, phone, Paresh, Akshay, Suniel | Welcome: Uday, Majnu, comedy, Nana, Anil, Akshay, painting, gangster
Krrish: Hrithik, superhero, mask, Jadoo, Priyanka, Singapore, flying, Rohit | Ra.One: SRK, videogame, robot, London, superhero, Kareena, Chammak, G.One
Pathaan: SRK, spy, RAW, Deepika, Jim, train, Tiger, Besharam | Jawan: SRK, bald, Nayanthara, Atlee, prison, vigilante, father, metro
Zindagi Na Milegi Dobara: Spain, roadtrip, friends, Hrithik, Farhan, diving, tomatina, bachelor | Dil Chahta Hai: friends, Goa, Aamir, Saif, Akshaye, Sydney, painting, fort
Bhool Bhulaiyaa: Akshay, haveli, Manjulika, ghost, psychiatrist, Vidya, Rooh, horror | Stree: ghost, Chanderi, Rajkummar, Shraddha, horror, comedy, tailor, Bicky
Kabir Singh: Shahid, surgeon, angry, alcohol, Preeti, remake, love, Kiara | Animal: Ranbir, father, violence, Rashmika, Bobby, gun, Vanga, Ranvijay
Gadar: SunnyDeol, Pakistan, handpump, Tara, Sakina, partition, train, Ameesha | Border: SunnyDeol, war, Longewala, soldiers, Sandese, 1971, desert, tanks
Lagaan: cricket, British, tax, village, Bhuvan, Aamir, drought, Oscar | Chak De India: hockey, SRK, women, coach, Kabir, team, seventy, Sharma
`},
  hollywood: { name: 'Hollywood movies', icon: '🎬', pairs: `
Titanic: ship, iceberg, Jack, Rose, ocean, sinking, DiCaprio, necklace | Avatar: blue, Pandora, Navi, Cameron, aliens, forest, 3D, Jake
Harry Potter: wizard, Hogwarts, wand, scar, Voldemort, magic, owl, Hermione | Lord of the Rings: ring, hobbit, Frodo, Gandalf, Mordor, elves, Gollum, journey
Iron Man: suit, Stark, armour, genius, Marvel, billionaire, reactor, Jarvis | Batman: Gotham, cape, Joker, dark, bat, Wayne, Alfred, mask
Spider-Man: web, Peter, Queens, mask, swing, MaryJane, spider, Marvel | Ant-Man: tiny, shrink, ants, suit, Marvel, Scott, quantum, heist
Jurassic Park: dinosaurs, island, T-Rex, park, DNA, raptors, Spielberg, amber | King Kong: ape, giant, island, EmpireState, NewYork, beauty, monster, Skull
Frozen: Elsa, Anna, snow, Olaf, ice, LetItGo, sisters, Arendelle | Moana: ocean, Maui, island, Polynesia, boat, chicken, Disney, voyage
Toy Story: Woody, Buzz, toys, Andy, Pixar, cowboy, space, friendship | Cars: McQueen, race, Pixar, Mater, Radiator, piston, speed, cars
The Lion King: Simba, Mufasa, Scar, Pride, HakunaMatata, Africa, Timon, cub | The Jungle Book: Mowgli, Baloo, Bagheera, ShereKhan, jungle, wolves, Kaa, India
Inception: dreams, Nolan, spinning, top, layers, DiCaprio, heist, kick | Interstellar: space, Nolan, wormhole, Murph, time, blackhole, farm, McConaughey
Fast and Furious: cars, family, Dom, racing, Diesel, heist, nitro, Toretto | Mission Impossible: Cruise, spy, Ethan, mask, IMF, stunts, rope, Hunt
Joker: clown, Gotham, stairs, Phoenix, laugh, villain, makeup, madness | Deadpool: Ryan, red, jokes, mercenary, swords, Marvel, chimichanga, wall
Barbie: pink, doll, Margot, Ken, Mattel, dreamhouse, beach, plastic | Oppenheimer: bomb, Nolan, atomic, physicist, Cillian, LosAlamos, Trinity, war
`},
  cs: { name: 'Computer science', icon: '💻', pairs: `
Python: snake, indentation, pip, Django, scripting, easy, numpy, AI | Java: coffee, JVM, Oracle, classes, Android, Spring, verbose, object
Stack: LIFO, push, pop, top, plates, recursion, undo, overflow | Queue: FIFO, enqueue, line, front, rear, printer, wait, ticket
RAM: memory, volatile, temporary, gigabytes, fast, sticks, speed, upgrade | Hard disk: storage, permanent, terabytes, spinning, files, backup, slow, drive
Virus: infection, spread, antivirus, malicious, attack, file, damage, hacker | Bug: error, mistake, debug, fix, crash, glitch, code, ticket
Google: search, Chrome, Android, Gmail, Maps, Pichai, giant, doodle | Microsoft: Windows, Office, Gates, Nadella, Excel, Xbox, Azure, Teams
Router: WiFi, internet, signal, lights, modem, network, ISP, antenna | Switch: network, ports, LAN, cables, ethernet, office, packets, hub
HTML: tags, web, structure, markup, div, page, browser, links | CSS: style, colors, layout, flexbox, design, fonts, pretty, selectors
Cloud: AWS, server, storage, online, Azure, remote, scalable, rent | Server: rack, host, backend, request, machine, datacenter, uptime, API
Password: secret, login, hidden, characters, strong, forgot, lock, account | OTP: SMS, code, temporary, digits, bank, verify, expiry, mobile
Linux: penguin, opensource, terminal, Ubuntu, kernel, free, Torvalds, sudo | Windows: Microsoft, start, blue, screen, update, desktop, Gates, popular
Array: index, elements, contiguous, fixed, list, loop, zero, size | Linked list: nodes, pointers, next, chain, head, dynamic, tail, traversal
`},
  sports: { name: 'Sports', icon: '🏏', pairs: `
Cricket: bat, wicket, sixer, IPL, Kohli, stumps, over, pitch | Baseball: bat, pitcher, homerun, America, glove, diamond, base, cap
Football: goal, kick, Messi, FIFA, penalty, striker, Ronaldo, offside | Hockey: stick, puck, goal, field, Dhyan, turf, India, ice
Badminton: shuttle, racket, Sindhu, net, smash, court, feather, Saina | Tennis: racket, ball, Federer, Wimbledon, serve, net, court, Nadal
Chess: king, checkmate, board, queen, pawns, Anand, strategy, knight | Carrom: striker, board, coins, queen, powder, pocket, flick, Diwali
Kabaddi: raid, breath, tackle, mat, PKL, India, chant, team | Kho kho: chase, sit, run, tag, pole, team, school, India
Boxing: gloves, punch, ring, knockout, Ali, round, bell, jab | Wrestling: grip, mat, Dangal, pin, takedown, WWE, Olympics, Haryana
Swimming: pool, water, laps, goggles, strokes, Phelps, dive, freestyle | Diving: board, jump, splash, water, flip, height, pool, platform
Cycling: pedals, helmet, wheels, Tour, road, bicycle, chain, race | Running: marathon, shoes, track, sprint, Bolt, fitness, jog, finish
Olympics: rings, medals, torch, gold, athletes, games, Paris, world | Asian Games: medals, Asia, Hangzhou, games, athletes, India, gold, continent
Golf: club, hole, green, putt, Tiger, caddie, course, swing | Bowling: pins, strike, lane, ball, spare, alley, shoes, gutter
`},
  everyday: { name: 'Everyday things', icon: '🏠', pairs: `
Pen: ink, write, cap, blue, refill, signature, ballpoint, exam | Pencil: lead, eraser, sharpen, wood, draw, sketch, grey, HB
Mobile: call, apps, screen, charger, selfie, WhatsApp, battery, pocket | Tablet: screen, bigger, iPad, apps, touch, games, reading, kids
Watch: time, wrist, strap, dial, Titan, hands, alarm, smartwatch | Clock: time, wall, tick, alarm, hands, hour, tower, battery
Umbrella: rain, monsoon, folding, black, wet, cover, handle, sun | Raincoat: rain, monsoon, hood, wet, plastic, yellow, school, wear
Chair: sit, legs, desk, wooden, office, back, plastic, table | Sofa: sit, comfy, living, cushions, TV, relax, nap, soft
Fan: ceiling, blades, summer, breeze, spin, switch, cool, speed | AC: cool, remote, summer, compressor, chill, bill, temperature, split
Toothbrush: teeth, morning, bristles, paste, bathroom, Colgate, brush, dentist | Comb: hair, teeth, mirror, morning, plastic, parting, oil, tangle
Bucket: water, bath, mug, plastic, bathroom, carry, fill, handle | Mug: water, bath, coffee, handle, pour, bathroom, cup, small
Pillow: sleep, soft, bed, head, cover, fight, cotton, night | Blanket: sleep, warm, winter, bed, cover, cozy, wool, night
Shoes: laces, feet, walk, leather, socks, Nike, pair, running | Slippers: feet, home, chappal, rubber, bathroom, comfy, flipflop, pair
Key: lock, door, chain, metal, open, house, bunch, car | Remote: TV, buttons, channel, batteries, sofa, lost, volume, AC
Mirror: reflection, glass, face, bathroom, selfie, wall, makeup, look | Window: glass, view, curtains, open, light, breeze, frame, grill
`},
  jobs: { name: 'Jobs', icon: '🧑‍🍳', pairs: `
Doctor: stethoscope, hospital, patient, medicine, white, coat, injection, clinic | Nurse: hospital, patient, care, injection, ward, uniform, night, shift
Teacher: school, class, chalk, students, homework, board, exam, marks | Professor: college, lecture, research, PhD, students, university, thesis, dean
Police: uniform, thief, jeep, station, whistle, lathi, law, siren | Soldier: army, border, uniform, gun, country, war, camp, brave
Chef: kitchen, cook, hat, recipe, restaurant, knife, spices, MasterChef | Waiter: restaurant, menu, order, tip, tray, serve, table, bill
Pilot: plane, cockpit, sky, uniform, flight, captain, airport, landing | Astronaut: space, rocket, moon, suit, NASA, gravity, ISRO, station
Actor: movies, camera, fame, stage, director, script, award, fans | Singer: songs, mic, voice, concert, playback, album, stage, music
Lawyer: court, case, judge, black, coat, argue, client, law | Judge: court, hammer, verdict, justice, robe, case, order, bench
Farmer: fields, crops, tractor, village, rain, harvest, cattle, seeds | Gardener: plants, flowers, watering, soil, garden, seeds, trimming, pots
Engineer: building, design, IIT, machines, project, bridge, software, degree | Architect: design, building, blueprint, drawing, houses, plan, structure, model
Barber: haircut, scissors, chair, shave, salon, razor, mirror, gossip | Tailor: stitch, needle, cloth, measure, sewing, blouse, thread, fitting
`},
};

const one = (s) => {
  const i = s.indexOf(':');
  const word = s.slice(0, i).trim();
  const clues = s.slice(i + 1).split(',').map((x) => x.trim()).filter((x) => x && !/\s/.test(x));
  return { word, clues };
};

export const CATS = Object.fromEntries(Object.entries(RAW).map(([k, c]) => [k, {
  name: c.name, icon: c.icon,
  pairs: c.pairs.trim().split('\n').map((line) => {
    const [x, y] = line.split('|').map(one);
    return { a: x.word, b: y.word, ca: x.clues, cb: y.clues };
  }),
}]));
export const CAT_ORDER = Object.keys(CATS);
export const DEFAULT_CATS = ['food', 'animals', 'places', 'telugu', 'hindi', 'hollywood'];
