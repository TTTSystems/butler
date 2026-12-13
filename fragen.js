/* Geschichten-Fragen: Enkel fragen, Oma und Opa erzählen (Version 5).
   Der Admin kann einzelne Fragen abschalten und eigene ergänzen. */
const STORY_CATS = [
  ['Kindheit', [
    'Wo bist du aufgewachsen und wie sah es dort aus?',
    'Was war dein liebstes Spielzeug als Kind?',
    'Welche Spiele habt ihr draußen gespielt?',
    'Wer waren deine besten Freunde als Kind?',
    'Was hast du als Kind am liebsten gegessen?',
    'Hattest du ein Haustier? Wie hieß es?',
    'Was hast du als Kind angestellt, wofür du Ärger bekommen hast?',
    'Wie sah dein Kinderzimmer aus?',
    'Welche Aufgaben musstest du zu Hause erledigen?',
    'Was wolltest du werden, als du klein warst?',
    'Woran erinnerst du dich bei deinen Großeltern?',
    'Wie hast du als Kind Weihnachten erlebt?'
  ]],
  ['Schule', [
    'Wie war dein erster Schultag?',
    'Wie bist du zur Schule gekommen?',
    'Welches Fach mochtest du am liebsten und welches gar nicht?',
    'Hattest du einen Lieblingslehrer oder eine Lieblingslehrerin?',
    'Wie streng war es damals in der Schule?',
    'Was hattest du in deiner Schultasche?',
    'Was hast du in den Pausen gemacht?',
    'Hast du mal geschummelt oder geschwänzt?',
    'Was war dein schönster Schulausflug?',
    'Wie lange bist du zur Schule gegangen?'
  ]],
  ['Jugend', [
    'Was hast du als Jugendlicher in deiner Freizeit gemacht?',
    'Welche Musik hast du als junger Mensch gehört?',
    'Wo seid ihr am Wochenende hingegangen?',
    'Was war deine erste große Anschaffung von eigenem Geld?',
    'Welche Mode war damals angesagt?',
    'Wann durftest du abends nach Hause kommen?',
    'Hattest du ein Fahrrad, Moped oder Auto?',
    'Wer war dein Schwarm oder Idol?',
    'Was hat dich als junger Mensch am meisten beschäftigt?',
    'Was würdest du deinem 18-jährigen Ich heute sagen?'
  ]],
  ['Kennenlernen und Liebe', [
    'Wie habt ihr beiden euch kennengelernt?',
    'Was ist dir als Erstes an Oma oder Opa aufgefallen?',
    'Wie war euer erstes Rendezvous?',
    'Wer hat den ersten Schritt gemacht?',
    'Wie hast du gemerkt, dass es Liebe ist?',
    'Was haben deine Eltern zu deiner großen Liebe gesagt?',
    'Wie lief der Heiratsantrag ab?',
    'Was ist das Geheimnis einer langen Ehe?',
    'Was war eure schönste gemeinsame Zeit?',
    'Worüber lacht ihr beide bis heute?'
  ]],
  ['Hochzeit und Familie', [
    'Wie war eure Hochzeit? Wo habt ihr gefeiert?',
    'Wie sah dein Hochzeitskleid oder Anzug aus?',
    'Wo habt ihr als Erstes zusammen gewohnt?',
    'Wie war es, als Mama oder Papa geboren wurde?',
    'Wie habt ihr die Namen für eure Kinder ausgesucht?',
    'Was hat Mama oder Papa als Kind gerne gemacht?',
    'Welchen Streich haben eure Kinder euch gespielt?',
    'Was war als junge Familie besonders schwer?',
    'Was war als junge Familie besonders schön?',
    'Welche Familientradition ist dir wichtig?',
    'Wie war es, zum ersten Mal Oma oder Opa zu werden?'
  ]],
  ['Arbeit und Beruf', [
    'Was war dein erster Job und was hast du verdient?',
    'Wie bist du zu deinem Beruf gekommen?',
    'Wie sah ein normaler Arbeitstag bei dir aus?',
    'Wer waren deine Kollegen und wie war der Chef?',
    'Was hat dir an deiner Arbeit am meisten Spaß gemacht?',
    'Was war das Schwierigste in deinem Berufsleben?',
    'Gab es eine lustige Geschichte von der Arbeit?',
    'Hast du eine Ausbildung oder Lehre gemacht? Wie war das?',
    'Wie hat sich deine Arbeit über die Jahre verändert?',
    'Welchen Beruf hättest du gerne noch ausprobiert?'
  ]],
  ['Zuhause und Heimat', [
    'Wie sah euer Haus früher aus?',
    'Was hat sich in unserem Ort am meisten verändert?',
    'Welche Geschäfte gab es früher im Ort?',
    'Wo hat man sich früher im Ort getroffen?',
    'Wie habt ihr früher geheizt und gewaschen?',
    'Wann hattet ihr das erste Telefon oder den ersten Fernseher?',
    'Wer waren eure Nachbarn und wie war das Miteinander?',
    'Was habt ihr im Garten angebaut?',
    'Welcher Ort in der Gegend ist dir besonders lieb?',
    'Welche Geschichte gibt es zu unserem Haus?'
  ]],
  ['Feste und Bräuche', [
    'Wie habt ihr früher Weihnachten gefeiert?',
    'Was gab es an Heiligabend zu essen?',
    'Wie war Ostern bei euch?',
    'Wie habt ihr Karneval oder Schützenfest gefeiert?',
    'Wie habt ihr Geburtstage gefeiert?',
    'Wie war deine Kommunion oder Konfirmation?',
    'Welches Fest im Jahr magst du am liebsten?',
    'Welche Bräuche gibt es heute nicht mehr?',
    'Was war das schönste Geschenk, das du je bekommen hast?',
    'Welches Lied wurde bei euch zu Festen gesungen?'
  ]],
  ['Essen und Rezepte', [
    'Was ist dein Lieblingsrezept? Wie geht es?',
    'Welches Gericht hat deine Mutter am besten gekocht?',
    'Was gab es bei euch sonntags zu essen?',
    'Welchen Kuchen backst du am liebsten?',
    'Was hast du als Erstes kochen gelernt?',
    'Was ist bei dir in der Küche mal schiefgegangen?',
    'Welches Essen von früher vermisst du heute?',
    'Habt ihr früher selbst eingemacht oder geschlachtet?',
    'Was ist dein Geheimtipp in der Küche?',
    'Welches Rezept soll in der Familie nie vergessen werden?'
  ]],
  ['Reisen und Ausflüge', [
    'Wohin ging deine erste große Reise?',
    'Wie habt ihr früher Urlaub gemacht?',
    'Was war dein schönster Urlaub?',
    'Wo warst du am weitesten weg von zu Hause?',
    'Welche Ausflüge habt ihr sonntags gemacht?',
    'Bist du schon mal geflogen? Wie war das erste Mal?',
    'Wohin würdest du gerne noch einmal reisen?',
    'Was ist dir auf einer Reise mal Lustiges passiert?',
    'Welche Stadt hat dir am besten gefallen?',
    'Wie war deine erste Fahrt mit dem eigenen Auto?'
  ]],
  ['Früher und heute', [
    'Was war früher besser als heute?',
    'Was ist heute viel besser als früher?',
    'Welche Erfindung hat dein Leben am meisten verändert?',
    'An welches wichtige Ereignis in der Welt erinnerst du dich genau?',
    'Wie hast du die Zeit nach dem Krieg erlebt?',
    'Wie habt ihr den Mauerfall erlebt?',
    'Was hat früher ein Brot oder eine Kugel Eis gekostet?',
    'Wie habt ihr ohne Handy Verabredungen gemacht?',
    'Was war die erste Sendung, die du im Fernsehen gesehen hast?',
    'Welches Spielzeug von heute hättest du als Kind gerne gehabt?'
  ]],
  ['Hobbys und Freizeit', [
    'Welche Hobbys hattest du im Laufe deines Lebens?',
    'Hast du ein Instrument gespielt oder im Chor gesungen?',
    'Welchen Sport hast du gemacht?',
    'In welchem Verein warst du?',
    'Welches Buch hat dich besonders beeindruckt?',
    'Welcher Film ist dein Lieblingsfilm?',
    'Was machst du heute am liebsten an einem freien Tag?',
    'Welches Lied ist dein absolutes Lieblingslied?',
    'Hast du etwas gesammelt?',
    'Welches Hobby würdest du gerne noch lernen?'
  ]],
  ['Über mich und das Leben', [
    'Worauf bist du in deinem Leben am meisten stolz?',
    'Was war der schönste Tag in deinem Leben?',
    'Was war die schwierigste Entscheidung, die du treffen musstest?',
    'Wer hat dich in deinem Leben am meisten geprägt?',
    'Wovor hattest du früher Angst?',
    'Was bringt dich heute zum Lachen?',
    'Wofür bist du dankbar?',
    'Was würdest du anders machen, wenn du noch einmal jung wärst?',
    'Welcher Spruch oder welches Motto begleitet dich?',
    'Was ist dir im Leben wirklich wichtig?'
  ]],
  ['Für die Enkel', [
    'Was wünschst du dir für uns Enkel?',
    'Welchen Rat gibst du mir für die Schule?',
    'Welchen Rat gibst du mir für die Liebe?',
    'Was sollte ich unbedingt einmal im Leben machen?',
    'Woran erkennt man einen guten Freund?',
    'Was hast du von deinen Enkeln gelernt?',
    'Welche Erinnerung mit uns Enkeln ist dir die liebste?',
    'Was sollen wir über unsere Familie nie vergessen?',
    'Welches Spiel sollten wir mal zusammen spielen?',
    'Was möchtest du mir noch beibringen?'
  ]]
];
// Flache Liste mit fester Nummer je Frage (für das Abschalten im Admin)
const STORY_Q = STORY_CATS.flatMap(([cat, qs]) => qs.map(text => ({ cat, text })));
STORY_Q.forEach((q, i) => q.i = i);
