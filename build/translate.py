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
    },
    # Brand fidelity (user decision): "Our World in Data" stays in Latin in
    # every language — sarvam literally translates it ("डेटा में हमारी दुनिया"),
    # which destroys the publication's name. Only the verb phrase translates.
    "vdem-index-reference": {
        "as": "Our World in Data-ত চাওক",
        "bn": "Our World in Data-তে ঘুরে দেখুন",
        "gu": "Our World in Data પર અન્વેષણ કરો",
        "hi": "Our World in Data पर देखें",
        "kn": "Our World in Data ನಲ್ಲಿ ಅನ್ವೇಷಿಸಿ",
        "ml": "Our World in Data-യിൽ പര്യവേക്ഷണം ചെയ്യുക",
        "mr": "Our World in Data वर पहा",
        "or": "Our World in Dataରେ ଅନୁସନ୍ଧାନ କରନ୍ତୁ",
        "pa": "Our World in Data 'ਤੇ ਵੇਖੋ",
        "ta": "Our World in Data இல் ஆராயுங்கள்",
        "te": "Our World in Data లో అన్వేషించండి",
        "ur": "Our World in Data پر دریافت کریں",
    },
    # Document-title fidelity: the report subtitle "Modi's Authoritarian
    # Playbook in India" is the name of an English publication — it stays in
    # Latin, exactly as the user's approved English copy has it. Sarvam
    # transliterated or semantically translated it in most packs. Postpositions
    # that must follow the Latin title are spaced for mixed-script readability.
    "views-timeline": {
        "as": "{hrw} হৈছে এক স্বতন্ত্ৰ সংস্থা যি বিশ্বজুৰি মানৱ অধিকাৰ উলংঘনৰ তদন্ত কৰে। এই সময়ৰেখা হৈছে HRW ৰ প্ৰতিবেদন {story} Modi's Authoritarian Playbook in India ৰ সম্পূৰ্ণ দৃশ্যগত ৰেকৰ্ড, যাক শ্ৰেণী আৰু মাহ অনুসৰি সজোৱা হৈছে।",
        "bn": "{hrw} একটি স্বাধীন সংস্থা, যা বিশ্বব্যাপী মানবাধিকার লঙ্ঘনের তদন্ত করে। এই টাইমলাইনটি HRW-এর রিপোর্ট {story} Modi's Authoritarian Playbook in India-এর একটি সম্পূর্ণ ভিজ্যুয়াল রেকর্ড, যা বিভাগ এবং মাস অনুসারে সাজানো হয়েছে।",
        "gu": "{hrw} એ વિશ્વભરમાં માનવ અધિકારોના ભંગની તપાસ કરતી એક સ્વતંત્ર સંસ્થા છે. આ સમયરેખા એચઆરડબલ્યુના અહેવાલ {story} Modi's Authoritarian Playbook in India નો સંપૂર્ણ દ્રશ્ય રેકોર્ડ છે, જે શ્રેણી અને મહિના દ્વારા ગોઠવાયેલ છે.",
        "hi": "{hrw} एक स्वतंत्र संगठन है जो दुनिया भर में मानवाधिकारों के हनन की जाँच करता है। यह टाइमलाइन एचआरडब्ल्यू रिपोर्ट {story} Modi's Authoritarian Playbook in India का पूरा दृश्य अभिलेख है, जो श्रेणी और महीने के अनुसार व्यवस्थित है।",
        "kn": "{hrw} ಒಂದು ಸ್ವತಂತ್ರ ಸಂಸ್ಥೆಯಾಗಿದ್ದು, ಇದು ಪ್ರಪಂಚದಾದ್ಯಂತ ಮಾನವ ಹಕ್ಕುಗಳ ಉಲ್ಲಂಘನೆಗಳ ಬಗ್ಗೆ ತನಿಖೆ ನಡೆಸುತ್ತದೆ. ಈ ಟೈಮ್‌ಲೈನ್ HRW ವರದಿ {story} Modi's Authoritarian Playbook in India ಯ ಸಂಪೂರ್ಣ ದೃಶ್ಯ ದಾಖಲೆಯಾಗಿದ್ದು, ವರ್ಗ ಮತ್ತು ತಿಂಗಳ ಪ್ರಕಾರ ಜೋಡಿಸಲಾಗಿದೆ.",
        "ml": "{hrw} എന്നത് ലോകമെമ്പാടുമുള്ള മനുഷ്യാവകാശ ലംഘനങ്ങളെക്കുറിച്ച് അന്വേഷിക്കുന്ന ഒരു സ്വതന്ത്ര സംഘടനയാണ്. ഈ ടൈംലൈൻ HRW റിപ്പോർട്ട് {story} Modi's Authoritarian Playbook in India എന്നതിന്റെ പൂർണ്ണ വിഷ്വൽ രേഖയാണ്, വിഭാഗം മാസം എന്നിവ അനുസരിച്ച് ക്രമീകരിച്ചിരിക്കുന്നത്.",
        "mr": "{hrw} ही जगभरातील मानवाधिकार उल्लंघनांची तपासणी करणारी एक स्वतंत्र संस्था आहे. ही टाइमलाइन एचआरडब्ल्यूच्या {story} Modi's Authoritarian Playbook in India या अहवालाचा संपूर्ण दृश्य रेकॉर्ड आहे, जो श्रेणी आणि महिन्यानुसार मांडलेला आहे.",
        "or": "{hrw} ହେଉଛି ଏକ ସ୍ୱାଧୀନ ସଂଗଠନ ଯାହା ସାରା ବିଶ୍ୱରେ ମାନବିକ ଅଧିକାର ଉଲ୍ଲଂଘନର ଅନୁସନ୍ଧାନ କରେ। ଏହି ଟାଇମଲାଇନ HRW ରିପୋର୍ଟ {story} Modi's Authoritarian Playbook in India ର ଏକ ସମ୍ପୂର୍ଣ୍ଣ ଭିଜୁଆଲ ରେକର୍ଡ, ଯାହା ବର୍ଗ ଏବଂ ମାସ ଅନୁସାରେ ସଜାଯାଇଛି।",
        "pa": "{hrw} ਇੱਕ ਸੁਤੰਤਰ ਸੰਸਥਾ ਹੈ ਜੋ ਦੁਨੀਆ ਭਰ ਵਿੱਚ ਮਨੁੱਖੀ ਅਧਿਕਾਰਾਂ ਦੀ ਉਲੰਘਣਾ ਦੀ ਜਾਂਚ ਕਰਦੀ ਹੈ। ਇਹ ਟਾਈਮਲਾਈਨ HRW ਦੀ ਰਿਪੋਰਟ {story} Modi's Authoritarian Playbook in India ਦਾ ਪੂਰਾ ਵਿਜ਼ੂਅਲ ਰਿਕਾਰਡ ਹੈ, ਜੋ ਕਿ ਸ਼੍ਰੇਣੀ ਅਤੇ ਮਹੀਨੇ ਅਨੁਸਾਰ ਵਿਵਸਥਿਤ ਹੈ।",
        "ta": "{hrw} என்பது உலகளவில் மனித உரிமை மீறல்களை விசாரிக்கும் ஒரு சுயாதீன அமைப்பு. இந்த காலவரிசை HRW அறிக்கை {story} Modi's Authoritarian Playbook in India இன் முழுமையான காட்சிப் பதிவாகும், வகை மற்றும் மாதத்தின்படி வரிசைப்படுத்தப்பட்டது.",
        "te": "{hrw} అనేది ప్రపంచవ్యాప్తంగా మానవ హక్కుల ఉల్లంఘనలపై దర్యాప్తు చేసే ఒక స్వతంత్ర సంస్థ. ఈ కాలక్రమం HRW నివేదిక {story} Modi's Authoritarian Playbook in India యొక్క పూర్తి దృశ్య రికార్డు, ఇది వర్గం మరియు నెల ప్రకారం అమర్చబడింది.",
        "ur": "{hrw} ایک آزاد تنظیم ہے جو دنیا بھر میں انسانی حقوق کی خلاف ورزیوں کی تحقیق کرتی ہے۔ یہ ٹائم لائن HRW رپورٹ {story} Modi's Authoritarian Playbook in India کا مکمل بصری ریکارڈ ہے، جو زمرے اور مہینے کے مطابق ترتیب دی گئی ہے۔",
    },
    # Targeted repairs of clear sarvam errors (the rest of each machine
    # translation was acceptable and is left as-is):
    #  - bn disclaimer said "approved or not approved", losing "affiliated"
    #  - mr/ta/or disclaimer half-translated or genericised the HRW brand
    "cr-public-service": {
        "bn": "এটি একটি জনসেবামূলক প্রকল্প; এটি হিউম্যান রাইটস ওয়াচ বা ভি-ডেম-এর সঙ্গে অধিভুক্ত নয় বা তাদের দ্বারা অনুমোদিতও নয়।",
        "mr": "हा एक सार्वजनिक सेवा प्रकल्प आहे, जो ह्युमन राइट्स वॉच किंवा व्ही-डेमशी संलग्न नाही किंवा त्यांच्याकडून समर्थित नाही.",
        "or": "ଏହା ଏକ ଜନସେବା ପ୍ରକଳ୍ପ, ଯାହା ହ୍ୟୁମନ୍ ରାଇଟ୍ସ ଓ୍ୱାଚ୍ ବା ଭି-ଡେମ୍ ସହ ସଂପୃକ୍ତ ନୁହେଁ କିମ୍ବା ସେମାନଙ୍କ ଦ୍ବାରା ସମର୍ଥିତ ନୁହେଁ।",
        "ta": "இது ஒரு பொதுச் சேவைத் திட்டம்; இது ஹ்யூமன் ரைட்ஸ் வாட்ச் அல்லது வி-டெம் உடன் இணைக்கப்படவில்லை அல்லது அவற்றால் அங்கீகரிக்கப்படவில்லை.",
    },
    # mr had a gender-agreement error (त्या for ते)
    "vdem-tip-investigations": {
        "mr": "लोकांना नागरी स्वातंत्र्ये किती प्रमाणात मिळतात आणि कायद्यासमोर ते किती समान आहेत.",
    },
    # hi/pa: match each pack's own established word for "index" (सूचकांक /
    # ਸੂਚਕਾਂਕ, already used in vdem-data-caption and views-indices-label)
    "vdem-index-name": {
        "hi": "{vdem} {index} सूचकांक",
        "pa": "{vdem} {index} ਸੂਚਕਾਂਕ",
    },
    # bn/pa/as misread "annual" as a noun ('সাল থেকে', 'ਸਾਲ {vdem} ਤੋਂ',
    # '{vdem} চনৰ পৰা') — the scores come *from* V-Dem, not from a year
    "views-overview": {
        "as": "গোটেই সময়ৰেখা একেলগে। ইয়াৰ বক্ৰৰেখাবোৰে {vdem} ৰ পৰা বাৰ্ষিক গণতন্ত্ৰৰ নম্বৰ (0–1) অনুসৰণ কৰে — ই ছুইডেনত অৱস্থিত এক গোলকীয় গৱেষণা প্ৰতিষ্ঠান, যিয়ে হাজাৰ হাজাৰ স্বতন্ত্ৰ পণ্ডিত আৰু দেশৰ বিশেষজ্ঞৰ মূল্যায়ন ব্যৱহাৰ কৰি বিশ্বজুৰি গণতন্ত্ৰৰ স্বাস্থ্য নিৰীক্ষণ কৰে।",
        "bn": "পুরো টাইমলাইনটি একবারে। এর বক্ররেখাগুলি {vdem} থেকে বার্ষিক গণতন্ত্রের স্কোর (0–1) ট্র্যাক করে — এটি সুইডেন-ভিত্তিক একটি বৈশ্বিক গবেষণা প্রতিষ্ঠান, যা হাজার হাজার স্বাধীন পণ্ডিত ও দেশ বিশেষজ্ঞদের মূল্যায়ন ব্যবহার করে বিশ্বব্যাপী গণতন্ত্রের স্বাস্থ্য পর্যবেক্ষণ করে।",
        "pa": "ਪੂਰੀ ਟਾਈਮਲਾਈਨ ਇਕੱਠੀ। ਇਸਦੇ ਕਰਵ {vdem} ਤੋਂ ਸਲਾਨਾ ਲੋਕਤੰਤਰ ਸਕੋਰ (0–1) ਨੂੰ ਟਰੈਕ ਕਰਦੇ ਹਨ — ਇਹ ਸਵੀਡਨ ਵਿੱਚ ਸਥਿਤ ਇੱਕ ਗਲੋਬਲ ਰਿਸਰਚ ਇੰਸਟੀਚਿਊਟ ਹੈ ਜੋ ਹਜ਼ਾਰਾਂ ਸੁਤੰਤਰ ਵਿਦਵਾਨਾਂ ਅਤੇ ਦੇਸ਼ ਦੇ ਮਾਹਿਰਾਂ ਦੇ ਮੁਲਾਂਕਣਾਂ ਦੀ ਵਰਤੋਂ ਕਰਕੇ ਦੁਨੀਆ ਭਰ ਵਿੱਚ ਲੋਕਤੰਤਰਾਂ ਦੀ ਸਿਹਤ ਨੂੰ ਟਰੈਕ ਕਰਦਾ ਹੈ।",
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
                "{end}": "770013", "{vdem}": "770014", "{index}": "770015",
                "{hrw}": "770016", "{story}": "770017"}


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
