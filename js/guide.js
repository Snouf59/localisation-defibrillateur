// Fiches « gestes qui sauvent » et métronome de massage cardiaque.
// Contenu aligné sur les recommandations françaises grand public
// (« Alerter – Masser – Défibriller ») et les recommandations européennes de
// réanimation (ERC). Ne remplace pas une formation.

export const NUMBERS = [
  { n: '15', label: 'SAMU', desc: 'Urgence médicale' },
  { n: '18', label: 'Pompiers', desc: 'Secours, incendie, accident' },
  { n: '112', label: 'Urgence européen', desc: 'Depuis tout téléphone, partout en Europe' },
  { n: '114', label: 'Sourds et malentendants', desc: 'Par SMS ou application', sms: true }
];

export const SHEETS = [
  {
    id: 'arret',
    title: 'Arrêt cardiaque',
    icon: '❤️',
    lead: 'La personne ne répond pas et ne respire pas (ou respire anormalement, par « hoquets »).',
    steps: [
      ['Alerter', 'Appelez le 15, le 18 ou le 112. Mettez le haut-parleur et suivez les consignes. Faites chercher un défibrillateur par une autre personne.'],
      ['Masser', 'À genoux à côté de la victime allongée sur le dos, sur un sol dur. Mains l\'une sur l\'autre au centre de la poitrine, bras tendus. Enfoncez de 5 à 6 cm chez l\'adulte, 100 à 120 fois par minute. Relâchez complètement entre chaque compression. Ne vous arrêtez pas.'],
      ['Défibriller', 'Dès que le DAE arrive : allumez-le et suivez ses instructions vocales. Collez les électrodes sur la poitrine nue, comme indiqué sur le schéma. Ne touchez pas la victime pendant l\'analyse et le choc, puis reprenez le massage immédiatement.']
    ],
    notes: [
      'Si vous êtes formé, vous pouvez alterner 30 compressions et 2 insufflations. Sinon, massez sans interruption.',
      'Enfant : même conduite. Enfoncez d\'environ un tiers de l\'épaisseur du thorax. Utilisez les électrodes enfant si le DAE en possède, sinon les électrodes adulte.',
      'Relayez-vous toutes les 2 minutes si possible : le massage est épuisant.',
      'Continuez jusqu\'à l\'arrivée des secours ou jusqu\'à ce que la victime respire normalement.'
    ],
    reassure: 'Vous ne pouvez pas aggraver la situation : sans action, la victime décède. Tout le monde peut utiliser un défibrillateur, il décide seul si un choc est nécessaire. La loi du 3 juillet 2020 protège le « citoyen sauveteur ».'
  },
  {
    id: 'pls',
    title: 'Perte de connaissance',
    icon: '🛌',
    lead: 'La personne ne répond pas mais respire normalement.',
    steps: [
      ['Libérer les voies aériennes', 'Desserrez ce qui gêne (col, ceinture). Basculez doucement la tête en arrière et élevez le menton.'],
      ['Mettre en position latérale de sécurité', 'Tournez la victime sur le côté, la tête stable, la bouche vers le sol, pour éviter qu\'elle ne s\'étouffe.'],
      ['Alerter et surveiller', 'Appelez le 15, le 18 ou le 112. Vérifiez la respiration en permanence : si elle s\'arrête, commencez le massage cardiaque.']
    ],
    notes: ['Ne donnez rien à boire ni à manger.', 'En cas de traumatisme (chute, accident), limitez les mouvements de la tête et du cou.']
  },
  {
    id: 'etouffement',
    title: 'Étouffement',
    icon: '🫁',
    lead: 'La personne ne peut plus parler, ni tousser, ni respirer, souvent en mangeant.',
    steps: [
      ['Claques dans le dos', 'Penchez la personne en avant. Donnez jusqu\'à 5 claques vigoureuses entre les omoplates, avec le plat de la main.'],
      ['Compressions abdominales', 'Si ça ne suffit pas : placez-vous derrière elle, poing fermé au-dessus du nombril, l\'autre main par-dessus. Tirez fortement vers vous et vers le haut, jusqu\'à 5 fois.'],
      ['Alterner et alerter', 'Alternez 5 claques et 5 compressions jusqu\'au désenclavement. Si elle perd connaissance : alertez et commencez le massage cardiaque.']
    ],
    notes: ['Si la personne tousse ou parle : encouragez-la à tousser, ne tapez pas dans le dos.', 'Femme enceinte ou personne obèse : compressions sur le bas du sternum (thoraciques).', 'Nourrisson : technique spécifique, apprise en formation.']
  },
  {
    id: 'hemorragie',
    title: 'Hémorragie',
    icon: '🩸',
    lead: 'Du sang coule abondamment et ne s\'arrête pas.',
    steps: [
      ['Appuyer', 'Comprimez fortement et directement la plaie avec la main, protégée si possible (gants, sac plastique, tissu propre).'],
      ['Allonger', 'Faites allonger la victime et maintenez la compression sans relâcher.'],
      ['Alerter', 'Faites appeler, ou appelez, le 15, le 18 ou le 112. Couvrez la victime et surveillez-la jusqu\'à l\'arrivée des secours.']
    ],
    notes: ['Un pansement compressif peut remplacer la main. Le garrot est réservé aux situations où la compression est impossible ou inefficace, idéalement par une personne formée.']
  },
  {
    id: 'alerter',
    title: 'Bien passer l\'alerte',
    icon: '📞',
    lead: 'Un appel clair fait gagner de précieuses minutes.',
    steps: [
      ['Qui ?', 'Donnez votre numéro de téléphone.'],
      ['Où ?', 'Adresse précise : commune, rue, numéro, étage, code d\'accès. L\'onglet « Ma position » vous aide.'],
      ['Quoi ?', 'Ce qui s\'est passé, le nombre de victimes, leur état (conscience, respiration), les gestes déjà faits.']
    ],
    notes: ['Ne raccrochez jamais le premier : l\'opérateur peut vous guider pas à pas.', 'Envoyez quelqu\'un accueillir les secours à l\'entrée.']
  }
];

// ---------------------------------------------------------------- métronome
export class Metronome {
  constructor(bpm = 110) { this.bpm = bpm; this.ctx = null; this.timer = null; this.count = 0; this.onBeat = null; }
  start() {
    if (this.timer) return;
    try {
      this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch { this.ctx = null; }
    const period = 60000 / this.bpm;
    let next = performance.now();
    const tick = () => {
      this.count++;
      this.beep(this.count % 30 === 0);
      if (this.onBeat) this.onBeat(this.count);
      next += period;
      this.timer = setTimeout(tick, Math.max(0, next - performance.now()));
    };
    tick();
  }
  beep(accent) {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain(), t = this.ctx.currentTime;
    o.frequency.value = accent ? 1320 : 880;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    o.connect(g).connect(this.ctx.destination);
    o.start(t); o.stop(t + 0.09);
  }
  stop() { clearTimeout(this.timer); this.timer = null; this.count = 0; }
  get running() { return !!this.timer; }
}
