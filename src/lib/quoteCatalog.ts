// Editorial translations; no generated attribution. Keep IDs stable across LTC and Lita.
export const quoteCatalog = [
 {
  "id": "smith-cost",
  "text": "El precio real de todo es el esfuerzo y la dificultad de conseguirlo.",
  "author": "Adam Smith",
  "category": "Economía",
  "reference": "La riqueza de las naciones, libro I, cap. V (1776)",
  "sourceUrl": "https://en.wikisource.org/wiki/The_Wealth_of_Nations/Book_I/Chapter_5",
  "paraphrase": false
 },
 {
  "id": "robinson-economics",
  "text": "El propósito de estudiar economía es aprender a no dejarse engañar por los economistas.",
  "author": "Joan Robinson",
  "category": "Economía",
  "reference": "Economic Philosophy (1962), fragmento",
  "sourceUrl": "https://www.paecon.net/PAEReview/issue22/Garrido22.htm",
  "paraphrase": false
 },
 {
  "id": "lovelace-engine",
  "text": "La máquina analítica no pretende originar nada por sí misma.",
  "author": "Ada Lovelace",
  "category": "Tecnología",
  "reference": "Notas sobre la máquina analítica, nota G (1843)",
  "sourceUrl": "https://psychclassics.yorku.ca/Lovelace/lovelace.htm",
  "paraphrase": false
 },
 {
  "id": "keynes-ideas",
  "text": "La dificultad no reside en las ideas nuevas, sino en escapar de las antiguas.",
  "author": "John Maynard Keynes",
  "category": "Economía",
  "reference": "Teoría general, prefacio (1936)",
  "sourceUrl": "https://hetwebsite.net/het/texts/keynes/preface.htm",
  "paraphrase": false
 },
 {
  "id": "ostrom-panacea",
  "text": "No existe una solución universal que funcione en todos los contextos.",
  "author": "Elinor Ostrom",
  "category": "Economía",
  "reference": "A Diagnostic Approach for Going Beyond Panaceas (2007), fragmento",
  "sourceUrl": "https://pmc.ncbi.nlm.nih.gov/articles/PMC2000497/",
  "paraphrase": false
 },
 {
  "id": "foucault-power",
  "text": "Donde hay poder, hay resistencia.",
  "author": "Michel Foucault",
  "category": "Filosofía",
  "reference": "Historia de la sexualidad, vol. I (1976)",
  "sourceUrl": "https://onwork.edu.au/bibitem/1978-Foucault%2CMichel-The%2Bhistory%2Bof%2Bsexuality%2BAn%2Bintroduction%2Bvolume%2BI-excerpt%2Bp.95/",
  "paraphrase": false
 },
 {
  "id": "franklin-time",
  "text": "El tiempo perdido nunca se recupera.",
  "author": "Benjamin Franklin",
  "category": "Tecnología",
  "reference": "The Way to Wealth (1758), fragmento",
  "sourceUrl": "https://www.gutenberg.org/cache/epub/43855/pg43855-images.html",
  "paraphrase": false
 },
 {
  "id": "carson-nature",
  "text": "En la naturaleza, nada existe por sí solo.",
  "author": "Rachel Carson",
  "category": "Ciencia",
  "reference": "Silent Spring (1962)",
  "sourceUrl": "https://www.rachelcarson.org/silent-spring",
  "paraphrase": false
 },
 {
  "id": "lyotard-meta",
  "text": "Defino lo posmoderno como la incredulidad ante los metarrelatos.",
  "author": "Jean-François Lyotard",
  "category": "Filosofía",
  "reference": "La condición posmoderna (1979)",
  "sourceUrl": "https://plato.stanford.edu/entries/lyotard/",
  "paraphrase": false
 },
 {
  "id": "luxemburg-freedom",
  "text": "La libertad es siempre y exclusivamente libertad para quien piensa diferente.",
  "author": "Rosa Luxemburg",
  "category": "Economía",
  "reference": "La revolución rusa (1918)",
  "sourceUrl": "https://www.marxists.org/archive/luxemburg/index.htm",
  "paraphrase": false
 },
 {
  "id": "darwin-confidence",
  "text": "La ignorancia engendra confianza con más frecuencia que el conocimiento.",
  "author": "Charles Darwin",
  "category": "Ciencia",
  "reference": "El origen del hombre, introducción (1871)",
  "sourceUrl": "https://www.gutenberg.org/files/25711/25711-h/25711-h.htm",
  "paraphrase": false
 },
 {
  "id": "wollstonecraft-power",
  "text": "No deseo que tengan poder sobre los hombres, sino sobre sí mismas.",
  "author": "Mary Wollstonecraft",
  "category": "Filosofía",
  "reference": "Vindicación de los derechos de la mujer (1792)",
  "sourceUrl": "https://www.gutenberg.org/cache/epub/3420/pg3420.html",
  "paraphrase": false
 },
 {
  "id": "edison-genius",
  "text": "El genio es uno por ciento de inspiración y noventa y nueve por ciento de transpiración.",
  "author": "Thomas Edison",
  "category": "Tecnología",
  "reference": "Harper’s Monthly, testimonio de M. A. Rosanoff (1932)",
  "sourceUrl": "https://www.quotationspage.com/quote/2054.html",
  "paraphrase": false
 },
 {
  "id": "goldin-work",
  "text": "Muchas mujeres que trabajaban en sus hogares quedaban fuera de las mediciones del trabajo de mercado.",
  "author": "Claudia Goldin",
  "category": "Economía",
  "reference": "Biografía Nobel (2023), idea expresada en paráfrasis",
  "sourceUrl": "https://www.nobelprize.org/prizes/economic-sciences/2023/goldin/biographical/",
  "paraphrase": true
 },
 {
  "id": "duflo-science",
  "text": "Los desafíos del mundo pueden ser fuentes de inspiración para nuestra ciencia.",
  "author": "Esther Duflo",
  "category": "Economía",
  "reference": "Conferencia Nobel (2019), fragmento",
  "sourceUrl": "https://www.nobelprize.org/prizes/economic-sciences/2019/duflo/lecture/",
  "paraphrase": false
 }
];

export const quoteByText = (text:string) => quoteCatalog.find(q=>q.text===text);
export const quoteById = (id:string) => quoteCatalog.find(q=>q.id===id);
export function normalizedFavorites(ids:unknown):string[]{
 return Array.isArray(ids)?Array.from(new Set<string>(ids.filter(id=>typeof id==='string'&&quoteById(id)))):[];
}
export function recommendedQuote(day:string,uid='',favoriteIds:unknown=[]){
 const favorites=normalizedFavorites(favoriteIds);
 let hash=0;for(const c of uid)hash=(Math.imul(hash,31)+c.charCodeAt(0))>>>0;
 const index=Math.floor(Date.parse(day+'T00:00:00Z')/86400000)+hash;
 const liked=quoteCatalog.filter(q=>favorites.includes(q.id));
 const available=quoteCatalog.filter(q=>!favorites.includes(q.id));
 const pool=available.length?available:quoteCatalog;
 const score=(q:typeof quoteCatalog[number])=>liked.reduce((n,f)=>n+(f.author===q.author?4:0)+(f.category===q.category?2:0),0);
 const best=Math.max(...pool.map(score));
 const candidates=liked.length&&index%4!==0&&best>0?pool.filter(q=>score(q)===best):pool;
 return candidates[((index%candidates.length)+candidates.length)%candidates.length]||quoteCatalog[0];
}
export function favoritesFromFields(fields:any):string[]{
 const values=fields?.ids?.arrayValue?.values;
 return normalizedFavorites(Array.isArray(values)?values.map((v:any)=>v?.stringValue):[]);
}
