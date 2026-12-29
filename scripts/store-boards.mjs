// The board in the pictures of the store: the same one in every language.
// Columns: ideas, to do, doing, done. Labels: music, food, money, urgent.

/** What each card has, in the order of the titles below. `due` is in days from today, `estimate` in minutes. */
export const CARDS = [
  { col: 0, labels: [1] }, { col: 0, labels: [0], people: [2] }, { col: 0 },
  { col: 1, labels: [3, 2], people: [0], due: -1, estimate: 120 }, { col: 1, labels: [1], people: [1], due: 3, estimate: 300 }, { col: 1, people: [2], due: 9, estimate: 480 }, { col: 1, labels: [2] },
  { col: 2, labels: [0, 3], people: [0, 2], due: 1, estimate: 390, main: true }, { col: 2, labels: [1], people: [1], due: 6, estimate: 240 },
  { col: 3, labels: [2], people: [0] }, { col: 3, people: [1] }, { col: 3, labels: [0] },
];
/** Where some of them are on the whiteboard, their color, and which others they depend on. The rest is still to be placed. */
export const NOTES = [
  { card: 11, x: 80, y: 80, color: 'purple' }, { card: 7, x: 390, y: 80, color: 'purple', needs: [11] }, { card: 1, x: 700, y: 80, color: 'purple', needs: [7] },
  { card: 9, x: 80, y: 340, color: 'green' }, { card: 3, x: 390, y: 340, color: 'green', needs: [9] }, { card: 6, x: 700, y: 340, color: 'green', needs: [3] },
  { card: 10, x: 80, y: 600, color: 'blue' }, { card: 4, x: 390, y: 600, color: 'orange', needs: [3] }, { card: 8, x: 700, y: 600, color: 'orange', needs: [4] },
];
/** Column of the ideas: they are not planned. */
export const UNPLANNED = 0;
export const PEOPLE = ['Anna Keller', 'Luca Moretti', 'Eva Martin'];
export const LABEL_COLORS = ['purple', 'orange', 'green', 'red'];

export const BOARDS = {
  en: {
    locale: 'en-US', board: 'Summer festival', whiteboard: 'Plan', columns: ['Ideas', 'To do', 'Doing', 'Done'], labels: ['Music', 'Food', 'Money', 'Urgent'],
    cards: ['Ice cream made by the school', 'Open stage for beginners', 'Paper lanterns along the river', 'Pay the deposit for the park', 'Choose the food trucks', 'Ask for volunteers', 'Compare two insurance offers',
      'Book the bands', 'Menu with prices', 'Permit from the town hall', 'Poster and tickets', 'Rent the speakers'],
    desc: 'Three bands, **40 minutes** each, with a break for dinner.\n\n- The stage is ready at 4 pm\n- Sound check by 5 pm\n\nContracts are in the [shared folder](https://example.com/festival).',
    list: 'Before signing', items: ['Agree on the date', 'Ask what they need on stage', 'Check the fee with Anna', 'Send the contract', 'Reserve the rooms'],
    comments: ['The Night Herons can play only after 8 pm.', 'Then they close the evening. **Perfect.**'],
    page: { title: 'How to choose a stage for an open-air concert', by: 'The Backyard Stage', text: ['A good stage is lower than you think. Sixty centimeters are enough for a crowd of three hundred, and everybody feels closer.', 'Measure the ground before you order: a slope you do not notice while walking is a problem for a drum kit.', 'Leave two meters behind the band. Someone will always need to cross.'] },
  },
  it: {
    locale: 'it-IT', board: 'Festa d’estate', whiteboard: 'Piano', columns: ['Idee', 'Da fare', 'In corso', 'Fatto'], labels: ['Musica', 'Cibo', 'Soldi', 'Urgente'],
    cards: ['Gelato fatto dalla scuola', 'Palco aperto ai principianti', 'Lanterne di carta lungo il fiume', 'Pagare l’acconto per il parco', 'Scegliere i food truck', 'Cercare volontari', 'Confrontare due assicurazioni',
      'Prenotare le band', 'Menu con i prezzi', 'Permesso del Comune', 'Locandina e biglietti', 'Noleggiare le casse'],
    desc: 'Tre band, **40 minuti** ciascuna, con una pausa per la cena.\n\n- Il palco è pronto alle 16\n- Prova suono entro le 17\n\nI contratti sono nella [cartella condivisa](https://example.com/festival).',
    list: 'Prima di firmare', items: ['Accordarsi sulla data', 'Chiedere cosa serve sul palco', 'Verificare il compenso con Anna', 'Inviare il contratto', 'Prenotare le stanze'],
    comments: ['I Night Herons possono suonare solo dopo le 20.', 'Allora chiudono la serata. **Perfetto.**'],
    page: { title: 'Come scegliere il palco per un concerto all’aperto', by: 'Il palco in cortile', text: ['Un buon palco è più basso di quanto pensi. Sessanta centimetri bastano per trecento persone, e tutti si sentono più vicini.', 'Misura il terreno prima di ordinare: una pendenza che camminando non noti è un problema per una batteria.', 'Lascia due metri dietro la band. Qualcuno dovrà sempre passare.'] },
  },
  de: {
    locale: 'de-DE', board: 'Sommerfest', whiteboard: 'Plan', columns: ['Ideen', 'Zu erledigen', 'In Arbeit', 'Erledigt'], labels: ['Musik', 'Essen', 'Geld', 'Dringend'],
    cards: ['Eis von der Schule', 'Offene Bühne für Neulinge', 'Papierlaternen am Fluss', 'Anzahlung für den Park leisten', 'Imbisswagen auswählen', 'Freiwillige suchen', 'Zwei Versicherungen vergleichen',
      'Bands buchen', 'Speisekarte mit Preisen', 'Genehmigung vom Rathaus', 'Plakat und Eintrittskarten', 'Lautsprecher mieten'],
    desc: 'Drei Bands, je **40 Minuten**, mit einer Pause zum Abendessen.\n\n- Die Bühne steht um 16 Uhr\n- Soundcheck bis 17 Uhr\n\nDie Verträge liegen im [gemeinsamen Ordner](https://example.com/festival).',
    list: 'Vor der Unterschrift', items: ['Termin vereinbaren', 'Bühnenbedarf erfragen', 'Gage mit Anna prüfen', 'Vertrag senden', 'Zimmer reservieren'],
    comments: ['Die Night Herons können erst nach 20 Uhr spielen.', 'Dann beschließen sie den Abend. **Perfekt.**'],
    page: { title: 'So finden Sie die richtige Bühne für ein Konzert im Freien', by: 'Die Hofbühne', text: ['Eine gute Bühne ist niedriger, als man denkt. Sechzig Zentimeter reichen für dreihundert Gäste, und alle fühlen sich näher dran.', 'Messen Sie den Boden vor der Bestellung: Ein Gefälle, das beim Gehen nicht auffällt, ist für ein Schlagzeug ein Problem.', 'Lassen Sie hinter der Band zwei Meter frei. Irgendwer muss immer vorbei.'] },
  },
  fr: {
    locale: 'fr-FR', board: 'Fête de l’été', whiteboard: 'Plan', columns: ['Idées', 'À faire', 'En cours', 'Terminé'], labels: ['Musique', 'Repas', 'Budget', 'Urgent'],
    cards: ['Glaces préparées par l’école', 'Scène ouverte aux débutants', 'Lanternes en papier au bord de l’eau', 'Payer l’acompte pour le parc', 'Choisir les food trucks', 'Trouver des bénévoles', 'Comparer deux assurances',
      'Réserver les groupes', 'Menu avec les prix', 'Autorisation de la mairie', 'Affiche et billets', 'Louer les enceintes'],
    desc: 'Trois groupes, **40 minutes** chacun, avec une pause pour le dîner.\n\n- La scène est prête à 16 h\n- Balances avant 17 h\n\nLes contrats sont dans le [dossier partagé](https://example.com/festival).',
    list: 'Avant de signer', items: ['Convenir de la date', 'Demander les besoins sur scène', 'Vérifier le cachet avec Anna', 'Envoyer le contrat', 'Réserver les chambres'],
    comments: ['Les Night Herons ne peuvent jouer qu’après 20 h.', 'Alors ils termineront la soirée. **Parfait.**'],
    page: { title: 'Comment choisir une scène pour un concert en plein air', by: 'La scène du jardin', text: ['Une bonne scène est plus basse qu’on ne le croit. Soixante centimètres suffisent pour trois cents personnes, et tout le monde se sent plus proche.', 'Mesurez le terrain avant de commander : une pente qu’on ne remarque pas en marchant est un problème pour une batterie.', 'Laissez deux mètres derrière le groupe. Il y a toujours quelqu’un qui doit passer.'] },
  },
  es: {
    locale: 'es-ES', board: 'Fiesta de verano', whiteboard: 'Plan', columns: ['Ideas', 'Por hacer', 'En curso', 'Hecho'], labels: ['Música', 'Comida', 'Dinero', 'Urgente'],
    cards: ['Helados hechos por la escuela', 'Escenario abierto a principiantes', 'Farolillos de papel junto al río', 'Pagar la señal del parque', 'Elegir los food trucks', 'Buscar voluntarios', 'Comparar dos seguros',
      'Contratar a los grupos', 'Menú con precios', 'Permiso del ayuntamiento', 'Cartel y entradas', 'Alquilar los altavoces'],
    desc: 'Tres grupos, **40 minutos** cada uno, con una pausa para cenar.\n\n- El escenario está listo a las 16:00\n- Prueba de sonido antes de las 17:00\n\nLos contratos están en la [carpeta compartida](https://example.com/festival).',
    list: 'Antes de firmar', items: ['Acordar la fecha', 'Preguntar qué necesitan', 'Revisar el caché con Anna', 'Enviar el contrato', 'Reservar las habitaciones'],
    comments: ['Los Night Herons solo pueden tocar después de las 20:00.', 'Entonces cierran la noche. **Perfecto.**'],
    page: { title: 'Cómo elegir el escenario para un concierto al aire libre', by: 'El escenario del patio', text: ['Un buen escenario es más bajo de lo que crees. Sesenta centímetros bastan para trescientas personas, y todos se sienten más cerca.', 'Mide el terreno antes de pedirlo: una pendiente que no notas al caminar es un problema para una batería.', 'Deja dos metros detrás del grupo. Siempre habrá alguien que tenga que pasar.'] },
  },
};
