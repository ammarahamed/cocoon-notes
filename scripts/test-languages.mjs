/* Sinhala, Tamil and the Sri Lankan mix: lines in the wrong script are
   caught (the real lines from a 16 Dec 2026 meeting where Sinhala came out
   as Hindi and Arabic), and the live model is told which languages to
   expect. Run: npm run test:languages */
import { offScript, offLanguage, englishInLocalLetters } from '../src/shared/script-check.js';
import { query } from '../src/main/live-query.js';

let fails = 0;
const eq = (what, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) return;
  fails++; console.log('✗ ' + what + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want));
};

/* Misheard: Hindi or Arabic for Sinhala. */
for (const t of ['Hello, मक्की की तीरना दो।', 'हिंदी।', 'अ...', 'स्लाइड असिस्टेंट रोटेशन वीडियो।', 'मضمة', 'مهمة، خلي تشرب.', 'हाँ, हाँ, धन्यवाद।', 'It can be Hindi. स्लाइड असिस्टेंट रोटेशन वीडियो।']) {
  eq('misheard in the mix: ' + t, offScript(t, 'mix'), true);
}
eq('misheard in Sinhala', offScript('कौन-कौन से है?', 'si'), true);
eq('misheard in Tamil', offScript('कौन-कौन से है?', 'ta'), true);

/* Right: Sinhala, Tamil, English, and all three mixed. */
for (const t of ['අද?', 'Hindi නෙමෙයි. Hello, මම කියන එක තේරෙනවද?', 'You should pick it up quickly.', 'மாடல்ஸ், செட்டிங்ஸ்', 'මම හෙට office එකට එන්නම්', 'naan naalaikku office-ku varuven', '12:30', '...', '']) {
  eq('fine in the mix: ' + t, offScript(t, 'mix'), false);
}
/* Other meetings aren't judged: Hindi is right in a Hindi meeting. */
eq('a Hindi meeting', offScript('हिंदी।', 'hi'), false);
eq('an English meeting', offScript('हिंदी।', 'en'), false);
eq('any language', offScript('हिंदी।', 'any'), false);

/* English in Tamil or Sinhala letters: real lines from a 17 Dec 2026
   meeting where English speech came out in Tamil letters. */
for (const t of ['அண்ட் ரைட் தட், ரைட்?', 'சோ யூசுவல்லி அன் ரைடர்ஸ் ல-ஆ.', 'ஆக்ஸெஸ் டு த ஃபைனான்ஸ் ரீல்.', 'ஓகே.', 'திங்ஸ் ரைட். ஸோ...', 'ரிஃபை ஆஹ் ப்ராம்ப்ட் சம்', 'லைக் அ ஃபைன் பிரிக்கெட்.', 'சோ, சோ இஸ்.', 'ஐ மீன் தட் விஜேட் வில்.', 'ஹலோ.', 'ஹேய், த யூசர் ஐடி த விஜய்.', 'அண்ட் ஈவன் ஐ டோன்ட் ஹேவ் எக்ஸெஸ். சோ இட்ஸ் இம்பார்ட்...', 'ஸ்பெ... அ, கெட் அதர்.', 'ඕකේ, සෝ අපි ස්ටාට් කරමු', 'රයිට්, ඉට්ස් ෆයින්']) {
  eq('English in local letters: ' + t, englishInLocalLetters(t, 'mix'), true);
}
/* Real Tamil and Sinhala stay as they are. */
for (const t of ['செம.', 'ம்.', 'நான் நாளைக்கு வருவேன்', 'இது ரொம்ப நல்லா இருக்கு', 'அவங்க சொன்னது சரிதான்', 'நாம அடுத்த வாரம் பார்க்கலாம்', 'எனக்கு புரியல', 'கொஞ்சம் மெதுவா பேசுங்க', 'சரி, அப்படியே செய்யலாம்', 'உங்க பேரு என்ன?', 'அவர் ரொம்ப சந்தோஷமா இருக்கார்', 'விஜய் நாளைக்கு வருவார்', 'මම හෙට එන්නම්', 'ඔයා කොහෙද ඉන්නේ?', 'අපි ලබන සතියේ හමුවෙමු', 'මට තේරුණේ නැහැ', 'හරි, එහෙම කරමු', 'එකක් දෙන්න', 'මටත් එන්න පුළුවන්', 'Hindi නෙමෙයි. Hello, මම කියන එක තේරෙනවද?', 'අද?', 'Okay, so let us start', 'හරි, තේරෙනවා']) {
  eq('real Tamil or Sinhala: ' + t, englishInLocalLetters(t, 'mix'), false);
}
eq('a Tamil-letters line in an English meeting is not judged', englishInLocalLetters('அண்ட் ரைட் தட்', 'en'), false);

/* The language the live model says it heard. */
eq('heard as Hindi', offLanguage('hin', 'mix'), true);
eq('heard as Arabic', offLanguage('ara', 'si'), true);
eq('heard as Sinhala', offLanguage('sin', 'mix'), false);
eq('heard as Tamil', offLanguage('ta', 'mix'), false);
eq('heard as English (en-US)', offLanguage('en-US', 'mix'), false);
eq('not said', offLanguage('', 'mix'), false);
eq('a Hindi meeting', offLanguage('hin', 'hi'), false);

/* The live model's settings. */
const q = (...a) => { const p = new URLSearchParams(query('tok', 'scribe_v3_live', ...a)); return { multilang: p.get('multilang_mode'), main: p.get('language_code'), also: p.getAll('secondary_languages') }; };
eq('the mix', q('mix', false, false), { multilang: 'true', main: 'si', also: ['en', 'ta'] });
eq('the mix, list refused', q('mix', false, true), { multilang: 'true', main: null, also: [] });
eq('the mix, everything refused', q('mix', true, false), { multilang: null, main: null, also: [] });
eq('Sinhala', q('si', false, false), { multilang: null, main: 'si', also: [] });
eq('Tamil', q('ta', false, false), { multilang: null, main: 'ta', also: [] });
eq('any language', q('any', false, false), { multilang: 'true', main: null, also: [] });
eq('English', q('en', false, false), { multilang: null, main: 'en', also: [] });

if (fails) { console.log(fails + ' failed'); process.exit(1); }
console.log('all passed');
