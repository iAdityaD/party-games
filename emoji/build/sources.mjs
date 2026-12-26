// The movie sets, and what counts as a well-enough-known movie in each.
//   lang   the Wikidata item of the original language
//   word   how Wikipedia names that language
//   links  how many Wikipedias must have an article on it
//   keep   the most movies the set may hold
export const SOURCES = {
  hollywood: { lang: 'Q1860', word: 'english', links: 22, keep: 1500 },
  hindi: { lang: 'Q1568', word: 'hindi', links: 4, keep: 800 },
  telugu: { lang: 'Q8097', word: 'telugu', links: 3, keep: 800 },
  tamil: { lang: 'Q5885', word: 'tamil', links: 3, keep: 500 },
  malayalam: { lang: 'Q36236', word: 'malayalam', links: 3, keep: 350 },
  kannada: { lang: 'Q33673', word: 'kannada', links: 3, keep: 250 },
  anime: { lang: 'Q5287', word: 'japanese', links: 15, keep: 300 },
};
