#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Translate the timeline's content into the twelve Eighth Schedule languages.

    SARVAM_API_KEY=... python3 build/translate.py             translate everything stale
    SARVAM_API_KEY=... python3 build/translate.py --lang hi   one language only
    SARVAM_API_KEY=... python3 build/translate.py --check     report what would be done

The pipeline is incremental: every translated item carries the hash of its
English source in the pack's _meta block. An item is re-translated only when
its source has changed — so hand corrections to a translation are never
overwritten, and adding events in 2027 costs only the new rows.

Packs live in build/i18n/<lang>.json and are keyed by content, not position:
an event's key is the FNV-1a hash of its date and title, the same hash the
page computes at runtime, so inserting rows never shifts a translation onto
the wrong event.
"""
import argparse
import csv
import hashlib
import io
import json
import os
import sys
import time
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD = os.path.join(ROOT, "build")
I18N = os.path.join(BUILD, "i18n")
EVENTS_CSV = os.path.join(ROOT, "hrw_india_timeline.csv")
STRINGS = os.path.join(I18N, "strings.en.json")

API = "https://api.sarvam.ai/translate"
MODEL = "sarvam-translate:v1"
MAX_INPUT = 1900          # the api allows 2000; keep margin

# pack code -> (sarvam code, native name, direction)
LANGS = {
    "as": ("as-IN", "অসমীয়া", "ltr"),
    "bn": ("bn-IN", "বাংলা", "ltr"),
    "gu": ("gu-IN", "ગુજરાતી", "ltr"),
    "hi": ("hi-IN", "हिन्दी", "ltr"),
    "kn": ("kn-IN", "ಕನ್ನಡ", "ltr"),
    "ml": ("ml-IN", "മലയാളം", "ltr"),
    "mr": ("mr-IN", "मराठी", "ltr"),
    "or": ("od-IN", "ଓଡ଼ିଆ", "ltr"),
    "pa": ("pa-IN", "ਪੰਜਾਬੀ", "ltr"),
    "ta": ("ta-IN", "தமிழ்", "ltr"),
    "te": ("te-IN", "తెలుగు", "ltr"),
    "ur": ("ur-IN", "اردو", "rtl"),
}

# Curated chrome translations that must remain idiomatic rather than literal.
# The masthead is a title, not a noun phrase: machine translation can flatten
# "The Modi Years" into an ambiguous possessive ("Modi's year(s)"), so each
# language uses its natural "Modi era" form instead.
UI_OVERRIDES = {
    "masthead-title": {
        "as": "মোদীৰ যুগ",
        "bn": "মোদী যুগ",
        "gu": "મોદી યુગ",
        "hi": "मोदी युग",
        "kn": "ಮೋದಿ ಯುಗ",
        "ml": "മോദി യുഗം",
        "mr": "मोदी युग",
        "or": "ମୋଦୀ ଯୁଗ",
        "pa": "ਮੋਦੀ ਯੁੱਗ",
        "ta": "மோடி யுகம்",
        "te": "మోదీ యుగం",
        "ur": "مودی کا دور",
    },
    "view-register": {
        "as": "লগবুক",
        "bn": "লগবুক",
        "gu": "લોગબુક",
        "hi": "लॉगबुक",
        "kn": "ಲಾಗ್ಬುಕ್",
        "ml": "ലോഗ്ബുക്ക്",
        "mr": "लॉगबुक",
        "or": "ଲଗବୁକ୍",
        "pa": "ਲੌਗਬੁੱਕ",
        "ta": "லாக்புக்",
        "te": "లాగ్‌బుక్",
        "ur": "لاگ بک",
    },
    "view-register-tip": {
        "as": "ঘটনাৱলীসমূহক কালক্ৰমিক লগবুক হিচাপে পঢ়ক",
        "bn": "ঘটনাগুলি কালানুক্রমিক লগবুক হিসেবে পড়ুন",
        "gu": "ઘટનાઓને કાલક્રમિક લોગબુક તરીકે વાંચો",
        "hi": "घटनाओं को कालानुक्रमिक लॉगबुक के रूप में पढ़ें",
        "kn": "ಘಟನೆಗಳನ್ನು ಕಾಲಾನುಕ್ರಮದ ಲಾಗ್ಬುಕ್ ಆಗಿ ಓದಿ",
        "ml": "സംഭവങ്ങൾ കാലാനുക്രമിക ലോഗ്ബുക്കായി വായിക്കുക",
        "mr": "घडामोडींना कालक्रमानुसार लॉगबुक म्हणून वाचा",
        "or": "ଘଟଣାଗୁଡ଼ିକୁ କାଳାନୁକ୍ରମିକ ଲଗବୁକ୍ ଭାବରେ ପଢ଼ନ୍ତୁ",
        "pa": "ਘਟਨਾਵਾਂ ਨੂੰ ਕਾਲਕ੍ਰਮਿਕ ਲੌਗਬੁੱਕ ਵਜੋਂ ਪੜ੍ਹੋ",
        "ta": "நிகழ்வுகளை காலவரிசை லாக்புக் ஆகப் படியுங்கள்",
        "te": "సంఘటనలను కాలక్రమానుగుణ లాగ్‌బుక్‌గా చదవండి",
        "ur": "واقعات کو زمانی ترتیب کے ساتھ لاگ بک کے طور پر پڑھیں",
    },
    "register-title": {
        "as": "লগবুক",
        "bn": "লগবুক",
        "gu": "લોગબુક",
        "hi": "लॉगबुक",
        "kn": "ಲಾಗ್ಬುಕ್",
        "ml": "ലോഗ്ബുക്ക്",
        "mr": "लॉगबुक",
        "or": "ଲଗବୁକ୍",
        "pa": "ਲੌਗਬੁੱਕ",
        "ta": "லாக்புக்",
        "te": "లాగ్‌బుక్",
        "ur": "لاگ بک",
    },
    # editorially curated explanatory copy: preserve the concise approved
    # wording rather than letting a future literal machine pass expand it
    "views-title": {
        "as": "দৃশ্যসমূহ",
        "bn": "দৃশ্যসমূহ",
        "gu": "વ્યૂઝ",
        "hi": "दृश्य",
        "kn": "ವೀಕ್ಷಣೆಗಳು",
        "ml": "വ്യൂകൾ",
        "mr": "दृश्ये",
        "or": "ଦୃଶ୍ୟଗୁଡ଼ିକ",
        "pa": "ਵਿਊਜ਼",
        "ta": "பார்வைகள்",
        "te": "వ్యూలు",
        "ur": "ویوز",
    },
    "views-timeline": {
        "as": "শ্ৰেণী আৰু মাহ অনুসৰি সজোৱা সম্পূৰ্ণ দৃশ্যমান অভিলেখ।",
        "bn": "বিভাগ ও মাস অনুযায়ী সাজানো সম্পূর্ণ দৃশ্যময় রেকর্ড।",
        "gu": "શ્રેણી અને મહિના મુજબ ગોઠવેલું સંપૂર્ણ દ્રશ્ય રેકોર્ડ.",
        "hi": "श्रेणी और महीने के अनुसार व्यवस्थित पूरा दृश्य अभिलेख।",
        "kn": "ವರ್ಗ ಮತ್ತು ತಿಂಗಳ ಪ್ರಕಾರ ಜೊಡಿಸಲಾದ ಸಂಪೂರ್ಣ ದೃಶ್ಯ ದಾಖಲೆ.",
        "ml": "വിഭാഗം മാസം എന്നിവയനുസരിച്ച് ക്രമീകരിച്ച സമ്പൂർണ്ണ ദൃശ്യ രേഖ.",
        "mr": "वर्ग आणि महिन्यानुसार मांडलेले संपूर्ण दृश्य अभिलेख.",
        "or": "ବର୍ଗ ଏବଂ ମାସ ଅନୁଯାୟୀ ସଜାଯାଇଥିବା ସମ୍ପୂର୍ଣ୍ଣ ଦୃଶ୍ୟ ରେକର୍ଡ।",
        "pa": "ਸ਼੍ਰੇਣੀ ਅਤੇ ਮਹੀਨੇ ਅਨੁਸਾਰ ਵਿਵਸਥਿਤ ਪੂਰਾ ਵਿਜ਼ੂਅਲ ਰਿਕਾਰਡ।",
        "ta": "வகை மற்றும் மாதம் வாரியாக ஒழுங்கமைக்கப்பட்ட முழு காட்சிப் பதிவு.",
        "te": "వర్గం మరియు నెల వారీగా అమర్చిన పూర్తి దృశ్య రికార్డు.",
        "ur": "زمرہ اور مہینے کے مطابق ترتیب دی گئی مکمل بصری نمائش۔",
    },
    "views-overview": {
        "as": "গোটেই টাইমলাইন একেলগে।",
        "bn": "পুরো টাইমলাইন একসঙ্গে।",
        "gu": "આખી સમયરેખા એકસાથે.",
        "hi": "पूरी टाइमलाइन एक साथ।",
        "kn": "ಇಡೀ ಟೈಮ್‌ಲೈನ್ ಒಂದೇ ಬಾರಿಗೆ.",
        "ml": "മുഴുവൻ ടൈംലൈനും ഒറ്റയടിക്ക്.",
        "mr": "संपूर्ण समयरेखा एकाच वेळी.",
        "or": "ସମ୍ପୂର୍ଣ୍ଣ ଟାଇମଲାଇନ ଏକାଥରକେ।",
        "pa": "ਪੂਰੀ ਟਾਈਮਲਾਈਨ ਇੱਕੋ ਵਾਰ।",
        "ta": "முழு காலவரிசையும் ஒரே நேரத்தில்.",
        "te": "మొత్తం టైమ్‌లైన్ ఒకేసారి.",
        "ur": "پوری ٹائم لائن ایک ساتھ۔",
    },
    "views-overview-vdem": {
        "as": "এই ৰেখাকেইডিয়ে {vdem}-ৰ বাৰ্ষিক গণতন্ত্ৰৰ স্ক’ৰ (0–1) অনুসৰি চলে; V‑Dem হৈছে ছুইডেনত অৱস্থিত এটা গোলকীয় গৱেষণা প্ৰতিষ্ঠান, যিয়ে হাজাৰ হাজাৰ স্বতন্ত্ৰ পণ্ডিত আৰু দেশ বিশেষজ্ঞৰ মূল্যায়ন ব্যৱহাৰ কৰি বিশ্বজুৰি গণতন্ত্ৰৰ স্বাস্থ্য অনুসৰণ কৰে।",
        "bn": "এই লাইনগুলো {vdem}-এর বার্ষিক গণতন্ত্রের স্কোর (0–1) অনুসরণ করে; V‑Dem সুইডেনভিত্তিক একটি বৈশ্বিক গবেষণা প্রতিষ্ঠান, যা হাজার হাজার স্বাধীন পণ্ডিত ও দেশ বিশেষজ্ঞের মূল্যায়ন ব্যবহার করে বিশ্বজুড়ে গণতন্ত্রের স্বাস্থ্য পর্যবেক্ষণ করে।",
        "gu": "આ રેખાઓ {vdem} ના વાર્ષિક લોકશાહી સ્કોર (0–1) ને ટ્રેક કરે છે; V‑Dem સ્વીડનમાં આવેલી વૈશ્વિક સંશોધન સંસ્થા છે, જે હજારો સ્વતંત્ર વિદ્વાનો અને દેશ નિષ્ણાતોના મૂલ્યાંકનનો ઉપયોગ કરીને વિશ્વભરમાં લોકશાહીની તંદુરસ્તીને ટ્રેક કરે છે.",
        "hi": "ये रेखाएँ {vdem} के वार्षिक लोकतंत्र स्कोर (0–1) को ट्रैक करती हैं; V‑Dem स्वीडन में स्थित एक वैश्विक शोध संस्थान है, जो हज़ारों स्वतंत्र विद्वानों और देश विशेषज्ञों के आकलन का उपयोग करके दुनिया भर में लोकतंत्रों के स्वास्थ्य को ट्रैक करता है।",
        "kn": "ಈ ರೇಖೆಗಳು {vdem} ನ ವಾರ್ಷಿಕ ಪ್ರಜಾಪ್ರಭುತ್ವ ಅಂಕಗಳನ್ನು (0–1) ಗಮನಿಸುತ್ತವೆ; V‑Dem ಸ್ವೀಡನ್‌ನಲ್ಲಿರುವ ಜಾಗತಿಕ ಸಂಶೋಧನಾ ಸಂಸ್ಥೆಯಾಗಿದ್ದು, ಸಾವಿರಾರು ಸ್ವತಂತ್ರ ವಿದ್ವಾಂಸರು ಮತ್ತು ದೇಶದ ತಜ್ಞರ ಮೌಲ್ಯಮಾಪನಗಳನ್ನು ಬಳಸಿ ಪ್ರಪಂಚದಾದ್ಯಂತ ಪ್ರಜಾಪ್ರಭುತ್ವಗಳ ಆರೋಗ್ಯವನ್ನು ಗಮನಿಸುತ್ತದೆ.",
        "ml": "ഈ വരകൾ {vdem}-ന്റെ വാർഷിക ജനാധിപത്യ സ്കോറുകൾ (0–1) പിന്തുടരുന്നു; സ്വീഡനിൽ ആസ്ഥാനമായുള്ള ആഗോള ഗവേഷണ സ്ഥാപനമായ V‑Dem, ആയിരക്കണക്കിന് സ്വതന്ത്ര പണ്ഡിതരുടെയും രാജ്യ വിദഗ്ധരുടെയും വിലയിരുത്തലുകൾ ഉപയോഗിച്ച് ലോകമെമ്പാടുമുള്ള ജനാധിപത്യങ്ങളുടെ ആരോഗ്യം നിരീക്ഷിക്കുന്നു.",
        "mr": "या रेषा {vdem} चे वार्षिक लोकशाही गुण (0–1) ट्रॅक करतात; V‑Dem हे स्वीडनमधील एक जागतिक संशोधन संस्था आहे, जी हजारो स्वतंत्र विद्वान आणि देश तज्ज्ञांच्या मूल्यमापनांचा वापर करून जगभरातील लोकशाहींच्या आरोग्याचा मागोवा घेते.",
        "or": "ଏହି ରେଖାଗୁଡ଼ିକ {vdem}ର ବାର୍ଷିକ ଗଣତନ୍ତ୍ର ସ୍କୋର (0–1)କୁ ଅନୁସରଣ କରେ; V‑Dem ସ୍ୱିଡେନ୍‌ରେ ଅବସ୍ଥିତ ଏକ ବିଶ୍ୱସ୍ତରୀୟ ଗବେଷଣା ଅନୁଷ୍ଠାନ, ଯାହା ହଜାର ହଜାର ସ୍ୱାଧୀନ ପଣ୍ଡିତ ଏବଂ ଦେଶ ବିଶେଷଜ୍ଞଙ୍କ ମୂଲ୍ୟାଙ୍କନ ବ୍ୟବହାର କରି ବିଶ୍ୱର ଗଣତନ୍ତ୍ରଗୁଡ଼ିକର ସ୍ୱାସ୍ଥ୍ୟ ଉପରେ ନଜର ରଖେ।",
        "pa": "ਇਹ ਲਾਈਨਾਂ {vdem} ਦੇ ਸਲਾਨਾ ਲੋਕਤੰਤਰ ਸਕੋਰ (0–1) ਨੂੰ ਟ੍ਰੈਕ ਕਰਦੀਆਂ ਹਨ; V‑Dem ਸਵੀਡਨ ਸਥਿਤ ਇੱਕ ਗਲੋਬਲ ਖੋਜ ਸੰਸਥਾ ਹੈ, ਜੋ ਹਜ਼ਾਰਾਂ ਆਜ਼ਾਦ ਵਿਦਵਾਨਾਂ ਅਤੇ ਦੇਸ਼ ਮਾਹਿਰਾਂ ਦੇ ਮੁਲਾਂਕਣਾਂ ਦੀ ਵਰਤੋਂ ਕਰਕੇ ਦੁਨੀਆ ਭਰ ਦੇ ਲੋਕਤੰਤਰਾਂ ਦੀ ਸਿਹਤ ਨੂੰ ਟ੍ਰੈਕ ਕਰਦਾ ਹੈ।",
        "ta": "இந்தக் கோடுகள் {vdem}-இன் ஆண்டு ஜனநாயக மதிப்பெண்களை (0–1) கண்காணிக்கின்றன; V‑Dem சுவீடனில் உள்ள ஒரு உலகளாவிய ஆராய்ச்சி நிறுவனம். இது ஆயிரக்கணக்கான சுயாதீன அறிஞர்கள் மற்றும் நாட்டு நிபுணர்களின் மதிப்பீடுகளைப் பயன்படுத்தி உலகெங்கும் உள்ள ஜனநாயகங்களின் நலனைக் கண்காணிக்கிறது.",
        "te": "ఈ గీతలు {vdem} వార్షిక ప్రజాస్వామ్య స్కోర్లను (0–1) ట్రాక్ చేస్తాయి; V‑Dem స్వీడన్‌లో ఉన్న ప్రపంచ పరిశోధనా సంస్థ. ఇది వేలాది స్వతంత్ర పండితులు మరియు దేశ నిపుణుల అంచనాలను ఉపయోగించి ప్రపంచవ్యాప్తంగా ప్రజాస్వామ్యాల ఆరోగ్యాన్ని ట్రాక్ చేస్తుంది.",
        "ur": "یہ لکیریں {vdem} کے سالانہ جمہوری اسکور (0–1) کو ٹریک کرتی ہیں؛ V‑Dem سویڈن میں قائم ایک عالمی تحقیقی ادارہ ہے جو ہزاروں آزاد اسکالرز اور ملکی ماہرین کی تشخیصات استعمال کرتے ہوئے دنیا بھر کی جمہوریتوں کی صحت کا جائزہ لیتا ہے۔",
    },
    "views-logbook": {
        "as": "সুলভ দৃশ্য: অবিচ্ছিন্ন পঠনৰ বাবে কালক্ৰমিক ক্ৰমত প্ৰতিটো ঘটনা।",
        "bn": "অ্যাক্সেসযোগ্য দৃশ্য: অবিচ্ছিন্ন পড়ার জন্য কালানুক্রমিক ক্রমে প্রতিটি ঘটনা।",
        "gu": "ઍક્સેસિબલ વ્યૂ: સતત વાંચન માટે કાલક્રમિક ક્રમમાં દરેક ઘટના.",
        "hi": "सुगम्य दृश्य: निरंतर पढ़ने के लिए कालानुक्रमिक क्रम में हर घटना।",
        "kn": "ಪ್ರವೇಶಾರ್ಹ ವೀಕ್ಷಣೆ: ನಿರಂತರ ಓದಿಗಾಗಿ ಕಾಲಾನುಕ್ರಮದಲ್ಲಿ ಪ್ರತಿಯೊಂದು ಘಟನೆ.",
        "ml": "ആക്സസ് ചെയ്യാവുന്ന വ്യൂ: തുടർച്ചയായ വായനയ്ക്കായി കാലാനുക്രമത്തിൽ ഓരോ സംഭവവും.",
        "mr": "प्रवेशयोग्य दृश्य: सतत वाचनासाठी कालक्रमानुसार प्रत्येक घटना.",
        "or": "ପ୍ରବେଶଯୋଗ୍ୟ ଦୃଶ୍ୟ: ଅବିଚ୍ଛିନ୍ନ ପଢ଼ିବା ପାଇଁ କାଳାନୁକ୍ରମିକ କ୍ରମରେ ପ୍ରତ୍ୟେକ ଘଟଣା।",
        "pa": "ਪਹੁੰਚਯੋਗ ਵਿਊ: ਲਗਾਤਾਰ ਪੜ੍ਹਨ ਲਈ ਕਾਲਕ੍ਰਮਿਕ ਕ੍ਰਮ ਵਿੱਚ ਹਰ ਘਟਨਾ।",
        "ta": "அணுகக்கூடிய பார்வை: தொடர்ச்சியான வாசிப்பிற்காக காலவரிசையில் ஒவ்வொரு நிகழ்வும்.",
        "te": "ప్రాప్యత కలిగిన వ్యూ: నిరంతర చదువు కోసం కాలక్రమానుగుణంగా ప్రతీ సంఘటన.",
        "ur": "قابلِ رسائی ویو: مسلسل مطالعے کے لیے زمانی ترتیب میں ہر واقعہ۔"
    }
}

CATS = [
    "Parliament & Legislation", "Investigative Agencies", "Judiciary",
    "Election Commission", "Human Rights & Civil Society", "Media & Speech",
    "Religious Minorities", "Citations",
]
CAT_EN = {
    "Parliament & Legislation":     ("Laws & Parliament", "Laws", "Bills, amendments and votes"),
    "Investigative Agencies":       ("Investigations", "Probes", "CBI, ED and NIA investigations"),
    "Judiciary":                    ("Courts", "Courts", "Court rulings and judgments"),
    "Election Commission":          ("Elections", "Elections", "How elections are run"),
    "Human Rights & Civil Society": ("Rights Groups", "Rights", "Watchdogs, lawyers, activists"),
    "Media & Speech":               ("Media & Speech", "Media", "Press, censorship, free speech"),
    "Religious Minorities":         ("Religious Minorities", "Minorities", "Violence against minorities"),
    "Citations":                    ("Citations", "Cites", "Dated report endnotes"),
}


# ---------------------------------------------------------------------------
# Abbreviation normalisation.
#
# The user's decision (Jan 2027): institutional acronyms are written as
# transliterated letter-names in the local script — সিবিআই, सीबीआई, ఈಡీ —
# the dominant practice of quality Indic newspapers, never bare Latin.
# Sarvam mostly complies but is inconsistent within and across events, so a
# deterministic pass rewrites both Latin leftovers and minority variants to
# one canonical form per acronym per language. The forms below are anchored
# to the majority forms found in the translated corpus itself where they
# existed (एसआईआर, எஸ்ஐஆர், চিবিআই→সিবিআই, సీబీఐ, ಸಿಬಿಐ) and to each script's
# letter-name conventions elsewhere. Idempotent; runs at write time and
# standalone via --normalize.
# ---------------------------------------------------------------------------
CANON = {
 "hi": {"SIR":"एसआईआर","CBI":"सीबीआई","ED":"ईडी","NIA":"एनआईए","UAPA":"यूएपीए","FCRA":"एफसीआरए","NCRB":"एनसीआरबी","NHRC":"एनएचआरसी","RTI":"आरटीआई","CAA":"सीएए","PMLA":"पीएमएलए","BJP":"बीजेपी"},
 "mr": {"SIR":"एसआईआर","CBI":"सीबीआई","ED":"ईडी","NIA":"एनआईए","UAPA":"यूएपीए","FCRA":"एफसीआरए","NCRB":"एनसीआरबी","NHRC":"एनएचआरसी","RTI":"आरटीआई","CAA":"सीएए","PMLA":"पीएमएलए","BJP":"बीजेपी"},
 "bn": {"SIR":"এসআইআর","CBI":"সিবিআই","ED":"ইডি","NIA":"এনআইএ","UAPA":"ইউএপিএ","FCRA":"এফসিআরএ","NCRB":"এনসিআরবি","NHRC":"এনএইচআরসি","RTI":"আরটিআই","CAA":"সিএএ","PMLA":"পিএমএলএ","BJP":"বিজেপি"},
 "as": {"SIR":"এসআইআৰ","CBI":"চিবিআই","ED":"ইডি","NIA":"এনআইএ","UAPA":"ইউএপিএ","FCRA":"এফচিআৰএ","NCRB":"এনচিআৰবি","NHRC":"এনএইচআৰচি","RTI":"আৰটিআই","CAA":"চিএএ","PMLA":"পিএমএলএ","BJP":"বিজেপি"},
 "gu": {"SIR":"એસઆઈઆર","CBI":"સીબીઆઈ","ED":"ઈડી","NIA":"એનઆઈએ","UAPA":"યુએપીએ","FCRA":"એફસીઆરએ","NCRB":"એનસીઆરબી","NHRC":"એનએચઆરસી","RTI":"આરટીઆઈ","CAA":"સીએએ","PMLA":"પીએમએલએ","BJP":"બીજેપી"},
 "pa": {"SIR":"ਐਸਆਈਆਰ","CBI":"ਸੀਬੀਆਈ","ED":"ਈਡੀ","NIA":"ਐਨਆਈਏ","UAPA":"ਯੂਏਪੀਏ","FCRA":"ਐਫਸੀਆਰਏ","NCRB":"ਐਨਸੀਆਰਬੀ","NHRC":"ਐਨਐੱਚਆਰਸੀ","RTI":"ਆਰਟੀਆਈ","CAA":"ਸੀਏਏ","PMLA":"ਪੀਐਮਐਲਏ","BJP":"ਬੀਜੇਪੀ"},
 "or": {"SIR":"ଏସଆଇଆର","CBI":"ସୀବୀଆଇ","ED":"ଈଡୀ","NIA":"ଏନଆଇଏ","UAPA":"ୟୁଏପିଏ","FCRA":"ଏଫସୀଆରଏ","NCRB":"ଏନସୀଆରବୀ","NHRC":"ଏନଏଚଆରସି","RTI":"ଆରଟିଆଇ","CAA":"ସୀଏଏ","PMLA":"ପୀଏମଏଲଏ","BJP":"ବୀଜେପୀ"},
 "ta": {"SIR":"எஸ்ஐஆர்","CBI":"சிபிஐ","ED":"ஈடி","NIA":"என்ஐஏ","UAPA":"யூஏபிஏ","FCRA":"எஃப்சிஆர்ஏ","NCRB":"என்சிஆர்பி","NHRC":"என்எச்ஆர்சி","RTI":"ஆர்டிஐ","CAA":"சிஏஏ","PMLA":"பிஎம்எல்ஏ","BJP":"பிஜேபி"},
 "te": {"SIR":"ఎస్ఐఆర్","CBI":"సీబీఐ","ED":"ఈడీ","NIA":"ఎన్ఐఏ","UAPA":"యూఏపీఏ","FCRA":"ఎఫ్సీఆర్ఏ","NCRB":"ఎన్సీఆర్బీ","NHRC":"ఎన్ఎచ్ఆర్సీ","RTI":"ఆర్టీఐ","CAA":"సీఏఏ","PMLA":"పీఎమ్ఎల్ఏ","BJP":"బీజేపీ"},
 "kn": {"SIR":"ಎಸ್ಐಆರ್","CBI":"ಸಿಬಿಐ","ED":"ಈಡಿ","NIA":"ಎನ್ಐಎ","UAPA":"ಯೂಎಪಿಎ","FCRA":"ಎಫ್ಸಿಆರ್ಎ","NCRB":"ಎನ್ಸಿಆರ್ಬಿ","NHRC":"ಎನ್ಎಚ್ಆರ್ಸಿ","RTI":"ಆರ್ಟಿಐ","CAA":"ಸಿಎಎ","PMLA":"ಪಿಎಮ್ಎಲ್ಎ","BJP":"ಬಿಜೆಪಿ"},
 "ml": {"SIR":"എസ്ഐആർ","CBI":"സിബിഐ","ED":"ഈഡി","NIA":"എൻഐഎ","UAPA":"യൂഎപിഎ","FCRA":"എഫ്സിആർഎ","NCRB":"എൻസിആർബി","NHRC":"എൻഎച്ച്ആർസി","RTI":"ആർടിഐ","CAA":"സിഎഎ","PMLA":"പിഎമ്എൽഎ","BJP":"ബിജെപി"},
}

# minority transliteration variants measured in the corpus, mapped to canon
VARIANTS = {
 "te": {"CBI": ["సిబిఐ"]},
}


def normalize_text(txt, code):
    import re as _re
    table = CANON.get(code)
    if not table or not txt:
        return txt
    for acr, canon in table.items():
        txt = _re.sub(r"(?<![A-Za-z])" + acr + r"(?![A-Za-z])", canon, txt)
        for var in VARIANTS.get(code, {}).get(acr, []):
            if var != canon:
                txt = txt.replace(var, canon)
    # a translation that glossed itself — এসআইআর (SIR) — collapses once the
    # Latin in the parenthesis is rewritten: X (X) reads as X
    for acr, canon in table.items():
        txt = txt.replace(canon + " (" + canon + ")", canon)
        txt = txt.replace("(" + canon + ") " + canon, canon)
    return txt


def normalize_pack(pack, code):
    n = 0
    for key, val in pack.get("events", {}).items():
        for field in ("t", "k", "s"):
            old = val.get(field)
            if old:
                new = normalize_text(old, code)
                if new != old:
                    val[field] = new
                    n += 1
    return n


# template placeholders are translated *inside the braces* by sarvam —
# "{cat}" comes back as "{ಬೆಕ್ಕು}" (the animal). Digits pass through
# untouched, so placeholders travel as numeric sentinels and return
# to braces after translation.
PLACEHOLDERS = {"{n}": "770001", "{total}": "770002", "{cat}": "770003",
                "{q}": "770004", "{min}": "770005", "{a}": "770006",
                "{b}": "770007", "{y0}": "770008", "{y1}": "770009",
                "{lang}": "770010", "{view}": "770011", "{start}": "770012",
                "{end}": "770013", "{vdem}": "770014"}


def shield(lines):
    out = []
    for line in lines:
        for ph, dig in PLACEHOLDERS.items():
            line = line.replace(ph, dig)
        out.append(line)
    return out


def unshield(lines):
    out = []
    for line in lines:
        for ph, dig in PLACEHOLDERS.items():
            line = line.replace(dig, ph)
        out.append(line)
    return out


def hkey(s):
    """FNV-1a, bit-identical to the hkey() the page runs in JavaScript."""
    h = 0x811c9dc5
    for ch in s:
        h ^= ord(ch)
        h = (h * 0x01000193) & 0xFFFFFFFF
    return format(h, "x")


def srchash(s):
    return hashlib.sha256(s.encode("utf-8")).hexdigest()[:12]


def read(path):
    with io.open(path, encoding="utf-8") as f:
        return f.read()


class Translator(object):
    def __init__(self, key):
        self.key = key
        self.calls = 0
        self.retries = 0

    def translate(self, text, target, attempts=4):
        body = json.dumps({
            "input": text,
            "source_language_code": "en-IN",
            "target_language_code": target,
            "model": MODEL,
        }).encode("utf-8")
        delay = 2
        for attempt in range(attempts):
            req = urllib.request.Request(API, data=body, headers={
                "Content-Type": "application/json",
                "api-subscription-key": self.key,
            })
            try:
                with urllib.request.urlopen(req, timeout=40) as r:
                    self.calls += 1
                    out = json.loads(r.read().decode("utf-8"))
                    return out["translated_text"]
            except urllib.error.HTTPError as exc:
                self.retries += 1
                if exc.code in (429, 500, 502, 503, 504) and attempt + 1 < attempts:
                    time.sleep(delay)
                    delay *= 2
                    continue
                raise RuntimeError("sarvam %s: %s" % (exc.code, exc.read()[:300]))
            except (urllib.error.URLError, TimeoutError):
                self.retries += 1
                if attempt + 1 < attempts:
                    time.sleep(delay)
                    delay *= 2
                    continue
                raise
        raise RuntimeError("unreachable")


def chunks_event(title, entities, summary):
    """One event as newline-separated lines: title, entities (when present),
    summary. The model keeps the line structure; empty entities need no
    translation at all, so they simply take no line."""
    lines = [title]
    if entities.strip():
        lines.append(entities)
    lines.append(summary)
    return lines


def translate_lines(tr, lines, target):
    """Translate a small structured block, verifying the line structure
    survives. On mismatch, fall back to one call per line."""
    if sum(len(x) for x in lines) + len(lines) > MAX_INPUT:
        # oversized: field by field, and the summary on its own
        return [tr.translate(x, target) if x.strip() else "" for x in lines]
    joined = "\n".join(lines)
    out = tr.translate(joined, target)
    out_lines = out.split("\n")
    if len(out_lines) == len(lines):
        return [x.strip() for x in out_lines]
    # structure broke — degrade to per-line calls rather than accept a merge
    return [tr.translate(x, target).strip() if x.strip() else "" for x in lines]


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--lang", help="translate only this pack code (e.g. hi)")
    ap.add_argument("--check", action="store_true", help="report what would be done, translate nothing")
    ap.add_argument("--ui-only", action="store_true", help="translate chrome strings only; leave event content untouched")
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--normalize", action="store_true", help="run only the abbreviation normalisation pass, no api calls")
    args = ap.parse_args()
    if args.ui_only and args.normalize:
        ap.error("--ui-only and --normalize cannot be used together")

    key = os.environ.get("SARVAM_API_KEY", "").strip()
    if not key and not args.check and not args.normalize:
        print("SARVAM_API_KEY is not set — export it first")
        return 1

    strings = json.loads(read(STRINGS))
    ui_src = {k: v for k, v in strings.items() if not k.startswith("_")}
    rows = list(csv.DictReader(io.open(EVENTS_CSV, encoding="utf-8")))
    events = []
    for r in rows:
        k = hkey(r["Date"] + "|" + r["Event Title"])
        events.append({
            "key": k,
            "title": r["Event Title"],
            "entities": r["Key Entities"],
            "summary": r["Event Summary"],
            "src": srchash(r["Event Title"] + "|" + r["Key Entities"] + "|" + r["Event Summary"]),
        })

    if args.normalize:
        total = 0
        for code in ([args.lang] if args.lang else sorted(LANGS)):
            path = os.path.join(I18N, "%s.json" % code)
            if not os.path.exists(path):
                continue
            pack = json.loads(read(path))
            n = normalize_pack(pack, code)
            if n:
                tmp = path + ".tmp"
                with io.open(tmp, "w", encoding="utf-8") as f:
                    json.dump(pack, f, ensure_ascii=False, indent=1, sort_keys=True)
                    f.write("\n")
                os.replace(tmp, path)
            print("  %s: %d fields normalised" % (code, n))
            total += n
        print("normalise done — %d fields" % total)
        return 0

    targets = [args.lang] if args.lang else sorted(LANGS)
    for code in targets:
        if code not in LANGS:
            print("unknown pack code %r — choices: %s" % (code, ", ".join(sorted(LANGS))))
            return 1

    tr = Translator(key)
    total_done = 0

    total_failures = 0
    for code in targets:
        sarvam_code, name, direction = LANGS[code]
        path = os.path.join(I18N, "%s.json" % code)
        if os.path.exists(path):
            pack = json.loads(read(path))
        else:
            pack = {"code": code, "name": name, "dir": direction,
                    "ui": {}, "cats": {}, "events": {}, "_meta": {"ui": {}, "cats": {}, "events": {}}}
        pack.setdefault("_meta", {}).setdefault("ui", {})
        pack["_meta"].setdefault("cats", {})
        pack["_meta"].setdefault("events", {})

        # ---------- work out what is missing or stale ----------
        ui_todo = [k for k, v in ui_src.items()
                   if k not in pack["ui"] or pack["_meta"]["ui"].get(k) != srchash(v)]
        cat_todo = [c for c in CATS
                    if c not in pack["cats"] or pack["_meta"]["cats"].get(c) != srchash("|".join(CAT_EN[c]))]
        ev_todo = [] if args.ui_only else [e for e in events
                   if e["key"] not in pack["events"] or pack["_meta"]["events"].get(e["key"]) != e["src"]]

        print("%s (%s): %d ui, %d categories, %d events to translate"
              % (code, name, len(ui_todo), len(cat_todo), len(ev_todo)))
        if args.check:
            continue

        # drop stale event entries whose source no longer exists — before the
        # skip below, because a deletion-only change has empty todo lists and
        # the cleanup must still run
        live = {e["key"] for e in events}
        cleaned = 0
        if not args.ui_only:
            for stale in [k for k in pack["events"] if k not in live]:
                del pack["events"][stale]
                pack["_meta"]["events"].pop(stale, None)
                cleaned += 1
        if not (ui_todo or cat_todo or ev_todo or cleaned):
            continue

        # ---------- build the task list ----------
        tasks = []   # (kind, key, lines)
        for k in ui_todo:
            tasks.append(("ui", k, [ui_src[k]]))
        for c in cat_todo:
            tasks.append(("cat", c, list(CAT_EN[c])))
        for e in ev_todo:
            tasks.append(("ev", e["key"], chunks_event(e["title"], e["entities"], e["summary"])))

        failures = []

        def work(task):
            kind, k, lines = task
            try:
                out = translate_lines(tr, shield(lines), sarvam_code)
                return (task, unshield(out), None)
            except Exception as exc:
                return (task, None, exc)

        done = 0
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            for task, out, err in pool.map(work, tasks):
                kind, k, lines = task
                if err is not None:
                    failures.append((kind, k, str(err)[:120]))
                    continue
                if kind == "ui":
                    # template placeholders must survive verbatim
                    src_line, out_line = lines[0], out[0]
                    import re as _re
                    missing = [p for p in _re.findall(r"\{\w+\}", src_line) if p not in out_line]
                    if missing:
                        failures.append((kind, k, "lost placeholder(s) %s" % ",".join(missing)))
                        continue
                    pack["ui"][k] = out_line
                    pack["_meta"]["ui"][k] = srchash(src_line)
                elif kind == "cat":
                    pack["cats"][k] = {"plain": out[0], "short": out[1], "gloss": out[2]}
                    pack["_meta"]["cats"][k] = srchash("|".join(CAT_EN[k]))
                else:
                    if len(lines) == 3:
                        entry = {"t": out[0], "k": out[1], "s": out[2]}
                    else:
                        entry = {"t": out[0], "k": "", "s": out[1]}
                    pack["events"][k] = entry
                    src = [e for e in events if e["key"] == k][0]
                    pack["_meta"]["events"][k] = src["src"]
                done += 1
                total_done += 1
                if done % 25 == 0:
                    print("  %s: %d/%d" % (code, done, len(tasks)))

        if not args.ui_only:
            normalize_pack(pack, code)
        for ui_key, by_lang in UI_OVERRIDES.items():
            if code in by_lang and ui_key in ui_src:
                pack["ui"][ui_key] = by_lang[code]
                pack["_meta"]["ui"][ui_key] = srchash(ui_src[ui_key])
        tmp = path + ".tmp"
        with io.open(tmp, "w", encoding="utf-8") as f:
            json.dump(pack, f, ensure_ascii=False, indent=1, sort_keys=True)
            f.write("\n")
        os.replace(tmp, path)
        total_failures += len(failures)
        print("  %s: wrote %s — %d items translated, %d failures"
              % (code, os.path.relpath(path, ROOT), done, len(failures)))
        for kind, k, msg in failures[:10]:
            print("    FAILED %s %s: %s" % (kind, k, msg))

    print("done — %d api calls, %d retries, %d items" % (tr.calls, tr.retries, total_done))
    return 1 if total_failures else 0


if __name__ == "__main__":
    sys.exit(main())
