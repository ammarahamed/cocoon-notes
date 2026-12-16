/* The consent check: messages follow the engines, and replies are read
 * the right way round. Run: npm run test:consent */
import * as C from '../src/shared/consent.js';

let bad = 0;
const eq = (name, got, want) => { if (got !== want) { bad++; console.error('✗ ' + name + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); } };

/* messages */
const cloud = { hear: 'cocoon', write: 'cocoon' }, local = { hear: 'local', write: 'local' };
eq('chat message, cloud', C.consentText(cloud), C.CONSENT_SERVICE);
eq('chat message, local', C.consentText(local), C.CONSENT_LOCAL);
eq('old default counts as unset', C.consentText({ ...local, consentText: C.CONSENT_OLD }), C.CONSENT_LOCAL);
eq('own chat message kept', C.consentText({ ...cloud, consentText: 'Hi, AI notes OK?' }), 'Hi, AI notes OK?');
eq('spoken, cloud', C.spokenText(cloud), C.SPOKEN_SERVICE);
eq('spoken, hear local only', C.spokenText({ hear: 'local', write: 'cocoon' }), C.SPOKEN_SERVICE);
eq('spoken, local', C.spokenText(local), C.SPOKEN_LOCAL);
eq('own spoken words kept', C.spokenText({ ...cloud, consent: { spoken: 'Notes are on.' } }), 'Notes are on.');
eq('a default is saved as empty', C.spokenToSave(C.SPOKEN_LOCAL), '');
eq('mode defaults to remind', C.consentMode({}), 'remind');
eq('mode speak', C.consentMode({ consent: { mode: 'speak' } }), 'speak');
eq('mode off', C.consentMode({ consent: { mode: 'off' } }), 'off');

/* announcing it yourself */
for (const s of ['Just so you know, I’m taking notes with an AI notetaker', 'Heads up, this is being recorded', 'I use Cocoon Notes for this', 'I take notes with AI, is that fine?'])
  eq('announcement: ' + s, C.soundsLikeAnnouncement(s), true);
for (const s of ['Let’s look at the budget', 'Can you share your screen?'])
  eq('not an announcement: ' + s, C.soundsLikeAnnouncement(s), false);

/* replies */
const cases = [
  ['Sure, that’s fine', 'yes'], ['Yeah go ahead', 'yes'], ['No problem at all', 'yes'], ['No worries', 'yes'],
  ['No, that’s fine', 'yes'], ['No no, it’s okay', 'yes'], ['No, I don’t mind', 'yes'], ['I don’t mind', 'yes'], ['Okay', 'yes'],
  ['No', 'no'], ['No, I’d rather not', 'no'], ['I’d rather you didn’t record this', 'no'], ['Please don’t record', 'no'],
  ['I’m not comfortable with that', 'no'], ['Can you turn it off?', 'no'], ['I don’t agree', 'no'], ['Let’s keep this off the record', 'no'],
  ['Let’s start with the numbers', ''], ['Morning everyone', ''],
  ['No, we didn’t get to the budget last week, so let’s start there', ''], ['Nope', 'no'], ['නැහැ', 'no'], ['இல்லை', 'no'],
  ['ඔව්, හරි', 'yes'], ['කමක් නෑ', 'yes'], ['එපා', 'no'], ['මම කැමති නැහැ', 'no'],
  ['சரி', 'yes'], ['பரவாயில்லை', 'yes'], ['வேண்டாம்', 'no'], ['Ow, hari', 'yes'], ['Kamak naha', 'yes'], ['Epa', 'no'], ['Vendam', 'no'],
];
for (const [text, want] of cases) eq('reply "' + text + '"', C.readReply(text), want);

/* the app's own words heard back */
eq('spoken default reads as nothing (service)', C.readReply(C.SPOKEN_SERVICE), '');
eq('spoken default reads as nothing (local)', C.readReply(C.SPOKEN_LOCAL), '');
const said = 'Notes are being taken. If you’d rather not, please say so now.';   // someone's own words, with a "rather not"
eq('echo alone is emptied', C.stripAnnouncement('If you’d rather not, please say so now.', said), '');
eq('echo with a yes keeps the yes', C.readReply(C.stripAnnouncement('Notes are being taken. If you’d rather not, please say so now. Sure, that’s fine.', said)), 'yes');
eq('echo then a real no', C.readReply(C.stripAnnouncement('please say so now. I’d rather not, thanks', said)), 'no');
eq('a reply that is not the echo is untouched', C.stripAnnouncement('No recording please', said), 'No recording please');
eq('default echo plus a reply', C.readReply(C.stripAnnouncement('and the audio isn’t kept. If anyone minds, please say so now. Sure, no problem.', C.SPOKEN_SERVICE)), 'yes');

const r = C.readReplies([
  { who: 'Them', text: 'Sure', t: 9 }, { who: 'Them', text: 'Fine by me', t: 20 },
  { who: 'Them', text: 'Actually, I’d rather not', t: 40 }, { who: 'Them', text: 'No', t: 90 },
], { from: 10, to: 70 });
eq('replies in the window', r.replies.length, 3);
eq('agreed count', r.agreed, 2);
eq('objection found', r.objection && r.objection.t, 40);

if (bad) { console.error(bad + ' failed'); process.exit(1); }
console.log('all passed');
