/* The consent check: messages follow the engines, and replies are read
 * the right way round. Run: npm run test:consent */
import * as C from '../src/shared/consent.js';

let bad = 0;
const eq = (name, got, want) => { if (got !== want) { bad++; console.error('✗ ' + name + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); } };

/* messages */
const cloud = { hear: 'cocoon', write: 'cocoon', recording: 'off' }, local = { hear: 'local', write: 'local', recording: 'off' };
eq('chat message, cloud', C.consentText(cloud), C.CONSENT_SERVICE);
eq('chat message, local', C.consentText(local), C.CONSENT_LOCAL);
eq('old default counts as unset', C.consentText({ ...local, consentText: C.CONSENT_OLD }), C.CONSENT_LOCAL);

/* recording or not: the default messages say which */
eq('recording defaults to until 5 minutes after', C.recordingMode({}), 'brief');
eq('recording off', C.recordingMode({ recording: 'off' }), 'off');
eq('recording kept', C.recordingMode({ recording: 'keep' }), 'keep');
eq('unknown recording value', C.recordingMode({ recording: 'x' }), 'brief');
const says = (t, re) => re.test(t);
for (const eng of [cloud, local]) {
  const w = eng === cloud ? 'cloud' : 'local';
  eq('no recording says so (chat, ' + w + ')', says(C.consentText({ ...eng, recording: 'off' }), /don’t keep a recording/), true);
  eq('no recording says so (spoken, ' + w + ')', says(C.spokenText({ ...eng, recording: 'off' }), /audio isn’t kept/), true);
  eq('5 minutes says deleted (chat, ' + w + ')', says(C.consentText({ ...eng, recording: 'brief' }), /deleted a few minutes after/), true);
  eq('5 minutes says deleted (spoken, ' + w + ')', says(C.spokenText({ ...eng, recording: 'brief' }), /deleted a few minutes after/), true);
  eq('kept says recording (chat, ' + w + ')', says(C.consentText({ ...eng, recording: 'keep' }), /recording the call/), true);
  eq('kept says recording (spoken, ' + w + ')', says(C.spokenText({ ...eng, recording: 'keep' }), /recording the audio/), true);
  eq('kept never claims no recording (chat, ' + w + ')', says(C.consentText({ ...eng, recording: 'keep' }), /don’t keep|isn’t kept|deleted/), false);
}
eq('a saved old default follows the new choice', C.consentText({ ...cloud, recording: 'keep', consentText: C.CONSENT_SERVICE }), C.consentText({ ...cloud, recording: 'keep' }));
eq('a spoken default follows the new choice', C.spokenText({ ...cloud, recording: 'brief', consent: { spoken: C.SPOKEN_SERVICE } }), C.spokenDefault({ ...cloud, recording: 'brief' }));
eq('any default is saved as empty', C.consentToSave(cloud, C.consentDefault({ ...local, recording: 'keep' })), '');
for (const t of C.ALL_DEFAULTS.spoken) eq('spoken default reads as nothing: ' + t.slice(0, 60), C.readReply(t), '');
for (const t of C.ALL_DEFAULTS.spoken) eq('spoken default stripped from its own echo: ' + t.slice(0, 40), C.readReply(C.stripAnnouncement(t + ' Sure, no problem.', t)), 'yes');
eq('own chat message kept', C.consentText({ ...cloud, consentText: 'Hi, AI notes OK?' }), 'Hi, AI notes OK?');
eq('spoken, cloud', C.spokenText(cloud), C.SPOKEN_SERVICE);
eq('spoken, hear local only', C.spokenText({ hear: 'local', write: 'cocoon', recording: 'off' }), C.SPOKEN_SERVICE);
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
