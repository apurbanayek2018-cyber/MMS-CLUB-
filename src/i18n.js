/*
 * MMS CLUB: frontend translations.
 * Default language: English.
 *
 * Public API:
 *   t(key, params, language)
 *   getLanguage()
 *   setLanguage(language)
 *   applyTranslations(root)
 *   setTextOverrides(overrides)
 *   onLanguageChange(callback)
 *   restoreTelegramLanguage()
 *
 * Admin overrides:
 *   { home: { en: "Home", bn: "হোম", hi: "होम" } }
 * or:
 *   { home: ["Home", "হোম", "होम"] }
 *
 * Empty overrides retain the built-in translation.
 * Text is rendered with textContent, never innerHTML.
 */

export const LANGUAGES = Object.freeze([
  { code: "en", label: "English" },
  { code: "bn", label: "বাংলা" },
  { code: "hi", label: "हिन्दी" }
]);

const LANGUAGE_INDEX = Object.freeze({
  en: 0,
  bn: 1,
  hi: 2
});

const STORAGE_KEY = "mms-club-language";
const CLOUD_KEY = "mms_club_language";
const subscribers = new Set();

export const TEXTS = Object.freeze({
  appName: ["MMS CLUB", "MMS CLUB", "MMS CLUB"],
  rewardsHub: ["Rewards Hub", "রিওয়ার্ড হাব", "रिवॉर्ड हब"],
  loading: ["Loading", "লোড হচ্ছে", "लोड हो रहा है"],
  retry: ["Retry", "আবার চেষ্টা করুন", "फिर कोशिश करें"],
  welcome: ["Welcome", "স্বাগতম", "स्वागत है"],
  welcomeName: [
    "Welcome, {name}",
    "স্বাগতম, {name}",
    "स्वागत है, {name}"
  ],
  enterApp: [
    "Enter MMS CLUB",
    "MMS CLUB খুলুন",
    "MMS CLUB खोलें"
  ],
  openInsideTelegram: [
    "Please open this app inside Telegram.",
    "অনুগ্রহ করে Telegram-এর ভেতরে এই অ্যাপ খুলুন।",
    "कृपया इस ऐप को Telegram के अंदर खोलें।"
  ],
  openTelegram: ["Open Telegram", "Telegram খুলুন", "Telegram खोलें"],
  offlineMessage: [
    "You are offline. Some actions are unavailable.",
    "ইন্টারনেট সংযোগ নেই। কিছু কাজ এখন করা যাবে না।",
    "इंटरनेट कनेक्शन नहीं है। कुछ काम अभी उपलब्ध नहीं हैं।"
  ],
  onlineAgain: [
    "You are back online.",
    "ইন্টারনেট সংযোগ ফিরে এসেছে।",
    "इंटरनेट कनेक्शन वापस आ गया है।"
  ],

  home: ["Home", "হোম", "होम"],
  earn: ["Earn", "আর্ন", "अर्न"],
  refer: ["Refer", "রেফার", "रेफ़र"],
  profile: ["Profile", "প্রোফাইল", "प्रोफ़ाइल"],
  virtualBalance: [
    "Virtual balance",
    "ভার্চুয়াল ব্যালান্স",
    "वर्चुअल बैलेंस"
  ],
  coins: ["Coins", "কয়েন", "कॉइन"],
  level: ["Level", "লেভেল", "लेवल"],
  xpProgress: ["{current} / {target} XP", "{current} / {target} XP", "{current} / {target} XP"],
  announcement: ["Announcement", "ঘোষণা", "घोषणा"],
  unlocks: ["Unlocks", "আনলক", "अनलॉक"],
  referrals: ["Referrals", "রেফারেল", "रेफ़रल"],
  tasksToday: ["Tasks today", "আজকের টাস্ক", "आज के टास्क"],
  searchLinks: ["Search links", "লিংক খুঁজুন", "लिंक खोजें"],
  trending: ["Trending", "জনপ্রিয়", "लोकप्रिय"],
  latest: ["Latest", "নতুন", "नए"],
  noLinks: ["No links found", "কোনো লিংক পাওয়া যায়নি", "कोई लिंक नहीं मिला"],
  tryAnotherSearch: [
    "Try another search.",
    "অন্য কিছু লিখে খুঁজুন।",
    "कुछ और खोजें।"
  ],
  noContent: [
    "No content is available yet.",
    "এখনো কোনো কনটেন্ট নেই।",
    "अभी कोई कॉन्टेंट उपलब्ध नहीं है।"
  ],

  completeAndEarn: [
    "Complete tasks and earn virtual coins",
    "টাস্ক সম্পূর্ণ করে ভার্চুয়াল কয়েন পান",
    "टास्क पूरे करके वर्चुअल कॉइन पाएँ"
  ],
  rewardedAds: ["Rewarded ads", "রিওয়ার্ড অ্যাড", "रिवॉर्ड वाले विज्ञापन"],
  watchTwoStepAds: [
    "Watch 2-step video ads",
    "২ ধাপে ভিডিও অ্যাড দেখুন",
    "2 चरणों में वीडियो विज्ञापन देखें"
  ],
  watchNStepAds: [
    "Watch {count}-step video ads",
    "{count} ধাপে ভিডিও অ্যাড দেখুন",
    "{count} चरणों में वीडियो विज्ञापन देखें"
  ],
  videoOne: ["Video 1", "ভিডিও ১", "वीडियो 1"],
  videoTwo: ["Video 2", "ভিডিও ২", "वीडियो 2"],
  videoNumber: ["Video {number}", "ভিডিও {number}", "वीडियो {number}"],
  reward: ["Reward", "রিওয়ার্ড", "रिवॉर्ड"],
  today: ["Today", "আজ", "आज"],
  watchAd: ["Watch ad", "অ্যাড দেখুন", "विज्ञापन देखें"],
  loadingAd: [
    "Loading ad…",
    "অ্যাড লোড হচ্ছে…",
    "विज्ञापन लोड हो रहा है…"
  ],
  adInProgress: [
    "Finish the ad to continue.",
    "চালিয়ে যেতে অ্যাডটি সম্পূর্ণ করুন।",
    "आगे बढ़ने के लिए विज्ञापन पूरा करें।"
  ],
  adVerifying: [
    "Waiting for reward verification…",
    "রিওয়ার্ড যাচাইয়ের অপেক্ষা হচ্ছে…",
    "रिवॉर्ड की पुष्टि का इंतज़ार है…"
  ],
  noAdsAvailable: [
    "No ads available right now.",
    "এখন কোনো অ্যাড পাওয়া যাচ্ছে না।",
    "अभी कोई विज्ञापन उपलब्ध नहीं है।"
  ],
  adNotCompleted: [
    "The ad was not completed. No reward was added.",
    "অ্যাডটি সম্পূর্ণ হয়নি। কোনো রিওয়ার্ড যোগ হয়নি।",
    "विज्ञापन पूरा नहीं हुआ। कोई रिवॉर्ड नहीं जोड़ा गया।"
  ],
  adDailyLimit: [
    "Daily ad limit reached. Come back tomorrow.",
    "আজকের অ্যাড সীমা শেষ। আগামীকাল আবার আসুন।",
    "आज के विज्ञापनों की सीमा पूरी हो गई। कल फिर आएँ।"
  ],
  stepProgress: [
    "{current} of {total} steps completed",
    "{total} ধাপের মধ্যে {current}টি সম্পূর্ণ",
    "{total} में से {current} चरण पूरे"
  ],
  rewardAdded: [
    "{amount} virtual coins added.",
    "{amount} ভার্চুয়াল কয়েন যোগ হয়েছে।",
    "{amount} वर्चुअल कॉइन जोड़े गए।"
  ],

  partnerTasks: ["Partner tasks", "পার্টনার টাস্ক", "पार्टनर टास्क"],
  availableTasks: ["Available tasks", "উপলব্ধ টাস্ক", "उपलब्ध टास्क"],
  noTasks: ["No tasks available", "কোনো টাস্ক নেই", "कोई टास्क उपलब्ध नहीं है"],
  verification: ["Verification", "যাচাই", "सत्यापन"],
  verificationTasks: [
    "Verification tasks",
    "ভেরিফিকেশন টাস্ক",
    "सत्यापन टास्क"
  ],
  noVerificationTasks: [
    "No verification tasks available",
    "কোনো ভেরিফিকেশন টাস্ক নেই",
    "कोई सत्यापन टास्क उपलब्ध नहीं है"
  ],
  start: ["Start", "শুরু করুন", "शुरू करें"],
  claim: ["Claim", "ক্লেইম করুন", "क्लेम करें"],
  completed: ["Completed", "সম্পূর্ণ", "पूरा हुआ"],
  waitSeconds: [
    "Wait {seconds}s",
    "{seconds} সেকেন্ড অপেক্ষা করুন",
    "{seconds} सेकंड रुकें"
  ],
  minimumSeconds: [
    "Minimum {seconds}s",
    "অন্তত {seconds} সেকেন্ড",
    "कम से कम {seconds} सेकंड"
  ],
  taskStarted: [
    "Task started. Return here to claim.",
    "টাস্ক শুরু হয়েছে। ক্লেইম করতে এখানে ফিরে আসুন।",
    "टास्क शुरू हुआ। क्लेम करने के लिए यहाँ वापस आएँ।"
  ],
  taskAlreadyDone: [
    "You have already completed this task.",
    "আপনি এই টাস্ক আগেই সম্পূর্ণ করেছেন।",
    "आप यह टास्क पहले ही पूरा कर चुके हैं।"
  ],
  taskNotStarted: [
    "Start the task before claiming.",
    "ক্লেইম করার আগে টাস্ক শুরু করুন।",
    "क्लेम करने से पहले टास्क शुरू करें।"
  ],
  taskTooSoon: [
    "Please wait before claiming this task.",
    "টাস্ক ক্লেইম করার আগে একটু অপেক্ষা করুন।",
    "टास्क क्लेम करने से पहले थोड़ा रुकें।"
  ],
  openTask: ["Open task", "টাস্ক খুলুন", "टास्क खोलें"],
  verificationCode: ["Verification code", "যাচাই কোড", "सत्यापन कोड"],
  verify: ["Verify", "যাচাই করুন", "सत्यापित करें"],
  codeRequired: [
    "Enter the verification code.",
    "যাচাই কোড লিখুন।",
    "सत्यापन कोड दर्ज करें।"
  ],
  codeWrong: [
    "The verification code is wrong.",
    "যাচাই কোডটি ভুল।",
    "सत्यापन कोड गलत है।"
  ],
  codeExpired: [
    "This verification code has expired.",
    "এই যাচাই কোডের মেয়াদ শেষ।",
    "इस सत्यापन कोड की अवधि समाप्त हो गई है।"
  ],

  inviteFriends: [
    "Invite friends to MMS CLUB",
    "বন্ধুদের MMS CLUB-এ আমন্ত্রণ জানান",
    "दोस्तों को MMS CLUB में बुलाएँ"
  ],
  yourReferralLink: [
    "Your referral link",
    "আপনার রেফারেল লিংক",
    "आपका रेफ़रल लिंक"
  ],
  referralDescription: [
    "Share your link. Qualified referrals are counted after they complete the required tasks.",
    "আপনার লিংক শেয়ার করুন। আমন্ত্রিত ব্যক্তি প্রয়োজনীয় টাস্ক শেষ করলে যোগ্য রেফারেল হিসেবে গণনা হবে।",
    "अपना लिंक शेयर करें। आमंत्रित व्यक्ति के ज़रूरी टास्क पूरे करने पर रेफ़रल योग्य माना जाएगा।"
  ],
  copy: ["Copy", "কপি করুন", "कॉपी करें"],
  copied: ["Copied.", "কপি হয়েছে।", "कॉपी हो गया।"],
  copyFailed: [
    "Copy failed. Select and copy the link manually.",
    "কপি হয়নি। লিংক নির্বাচন করে নিজে কপি করুন।",
    "कॉपी नहीं हुआ। लिंक चुनकर खुद कॉपी करें।"
  ],
  share: ["Share", "শেয়ার করুন", "शेयर करें"],
  referralShareText: [
    "Join me on MMS CLUB for tasks and virtual coins.",
    "টাস্ক ও ভার্চুয়াল কয়েনের জন্য আমার সাথে MMS CLUB-এ যোগ দিন।",
    "टास्क और वर्चुअल कॉइन के लिए मेरे साथ MMS CLUB में जुड़ें।"
  ],
  referralNotConfigured: [
    "The referral link is not configured yet.",
    "রেফারেল লিংক এখনো সেট করা হয়নি।",
    "रेफ़रल लिंक अभी सेट नहीं है।"
  ],
  qualified: ["Qualified", "যোগ্য", "योग्य"],
  pending: ["Pending", "অপেক্ষমাণ", "लंबित"],
  progress: ["Progress", "অগ্রগতি", "प्रगति"],
  referralMilestones: [
    "Referral milestones",
    "রেফারেল মাইলস্টোন",
    "रेफ़रल माइलस्टोन"
  ],
  milestoneTarget: [
    "{count} qualified referrals",
    "{count}টি যোগ্য রেফারেল",
    "{count} योग्य रेफ़रल"
  ],
  milestoneBonus: [
    "{amount} virtual coin bonus",
    "{amount} ভার্চুয়াল কয়েন বোনাস",
    "{amount} वर्चुअल कॉइन बोनस"
  ],
  achieved: ["Achieved", "অর্জিত", "हासिल हुआ"],
  noMilestones: [
    "No milestones configured.",
    "কোনো মাইলস্টোন সেট করা হয়নি।",
    "कोई माइलस्टोन सेट नहीं है।"
  ],
  recent: ["Recent", "সাম্প্রতিক", "हाल के"],
  latestReferrals: [
    "Latest referrals",
    "সাম্প্রতিক রেফারেল",
    "हाल के रेफ़रल"
  ],
  noReferrals: [
    "No referrals yet",
    "এখনো কোনো রেফারেল নেই",
    "अभी कोई रेफ़रल नहीं है"
  ],
  referredMember: [
    "Invited member",
    "আমন্ত্রিত সদস্য",
    "आमंत्रित सदस्य"
  ],

  telegramId: ["Telegram ID", "Telegram আইডি", "Telegram आईडी"],
  requirements: ["Requirements", "শর্ত", "शर्तें"],
  withdrawalRequirements: [
    "Withdrawal requirements",
    "উইথড্রয়ের শর্ত",
    "निकासी की शर्तें"
  ],
  request: ["Request", "অনুরোধ", "अनुरोध"],
  withdrawCoins: [
    "Withdraw virtual coins",
    "ভার্চুয়াল কয়েন উইথড্র",
    "वर्चुअल कॉइन निकासी"
  ],
  method: ["Method", "পদ্ধতি", "तरीका"],
  selectMethod: [
    "Select a method",
    "পদ্ধতি বেছে নিন",
    "तरीका चुनें"
  ],
  walletOrId: [
    "Wallet or account ID",
    "ওয়ালেট বা অ্যাকাউন্ট আইডি",
    "वॉलेट या अकाउंट आईडी"
  ],
  amount: ["Amount", "পরিমাণ", "राशि"],
  minimumWithdrawal: [
    "Minimum: {minimum} coins",
    "সর্বনিম্ন: {minimum} কয়েন",
    "न्यूनतम: {minimum} कॉइन"
  ],
  withdrawalRange: [
    "Minimum: {minimum} coins. Maximum: {maximum} coins.",
    "সর্বনিম্ন: {minimum} কয়েন। সর্বোচ্চ: {maximum} কয়েন।",
    "न्यूनतम: {minimum} कॉइन। अधिकतम: {maximum} कॉइन।"
  ],
  virtualCoinNote: [
    "Coins are virtual. Approval does not transfer real money.",
    "কয়েন ভার্চুয়াল। অনুমোদন হলে বাস্তব টাকা পাঠানো হয় না।",
    "कॉइन वर्चुअल हैं। मंज़ूरी मिलने से वास्तविक पैसे ट्रांसफ़र नहीं होते।"
  ],
  submitRequest: [
    "Submit request",
    "অনুরোধ জমা দিন",
    "अनुरोध भेजें"
  ],
  confirmWithdrawal: [
    "Submit a request for {amount} virtual coins? These coins will be reserved while the request is pending.",
    "{amount} ভার্চুয়াল কয়েনের অনুরোধ জমা দেবেন? অনুরোধ অপেক্ষমাণ থাকলে এই কয়েন সংরক্ষিত থাকবে।",
    "{amount} वर्चुअल कॉइन का अनुरोध भेजें? अनुरोध लंबित रहने तक ये कॉइन आरक्षित रहेंगे।"
  ],
  withdrawalSubmitted: [
    "Your request was submitted for review.",
    "আপনার অনুরোধ পর্যালোচনার জন্য জমা হয়েছে।",
    "आपका अनुरोध समीक्षा के लिए भेज दिया गया है।"
  ],
  walletInvalid: [
    "Enter a valid wallet or account identifier.",
    "সঠিক ওয়ালেট বা অ্যাকাউন্ট আইডি লিখুন।",
    "सही वॉलेट या अकाउंट आईडी दर्ज करें।"
  ],
  invalidAmount: [
    "Enter a positive whole number of coins.",
    "কয়েনের পরিমাণ ধনাত্মক পূর্ণসংখ্যায় লিখুন।",
    "कॉइन की संख्या धनात्मक पूर्णांक में दर्ज करें।"
  ],
  insufficientCoins: [
    "You do not have enough coins.",
    "আপনার পর্যাপ্ত কয়েন নেই।",
    "आपके पास पर्याप्त कॉइन नहीं हैं।"
  ],
  history: ["History", "ইতিহাস", "इतिहास"],
  withdrawalHistory: [
    "Withdrawal history",
    "উইথড্রয়ের ইতিহাস",
    "निकासी का इतिहास"
  ],
  noWithdrawalRequests: [
    "No withdrawal requests",
    "কোনো উইথড্র অনুরোধ নেই",
    "कोई निकासी अनुरोध नहीं है"
  ],
  approved: ["Approved", "অনুমোদিত", "मंज़ूर"],
  rejected: ["Rejected", "বাতিল", "अस्वीकृत"],
  requestDate: ["Request date", "অনুরোধের তারিখ", "अनुरोध की तारीख"],
  adminNote: ["Admin note", "অ্যাডমিনের মন্তব্য", "एडमिन की टिप्पणी"],

  settings: ["Settings", "সেটিংস", "सेटिंग्स"],
  appPreferences: [
    "App preferences",
    "অ্যাপের পছন্দ",
    "ऐप की पसंद"
  ],
  language: ["Language", "ভাষা", "भाषा"],
  languageSaved: [
    "Language updated.",
    "ভাষা পরিবর্তন হয়েছে।",
    "भाषा बदल दी गई।"
  ],
  support: ["Support", "সহায়তা", "सहायता"],
  supportUnavailable: [
    "The support link is not configured yet.",
    "সহায়তার লিংক এখনো সেট করা হয়নি।",
    "सहायता लिंक अभी सेट नहीं है।"
  ],
  refreshApp: ["Refresh app", "অ্যাপ রিফ্রেশ করুন", "ऐप रीफ़्रेश करें"],
  requiredTasks: ["Required tasks", "প্রয়োজনীয় টাস্ক", "ज़रूरी टास्क"],
  noRequiredTasks: [
    "No tasks are required for this link.",
    "এই লিংকের জন্য কোনো টাস্ক প্রয়োজন নেই।",
    "इस लिंक के लिए कोई टास्क ज़रूरी नहीं है।"
  ],
  unlock: ["Unlock", "আনলক করুন", "अनलॉक करें"],
  unlocked: ["Unlocked", "আনলক হয়েছে", "अनलॉक हो गया"],
  locked: ["Locked", "লক করা", "लॉक है"],
  getFile: ["Get file", "ফাইল নিন", "फ़ाइल पाएँ"],
  openLink: ["Open link", "লিংক খুলুন", "लिंक खोलें"],
  tasksIncomplete: [
    "Finish all required tasks before unlocking this link.",
    "লিংক আনলক করার আগে প্রয়োজনীয় সব টাস্ক শেষ করুন।",
    "लिंक अनलॉक करने से पहले सभी ज़रूरी टास्क पूरे करें।"
  ],
  linkUnavailable: [
    "This link is not available.",
    "এই লিংকটি উপলব্ধ নয়।",
    "यह लिंक उपलब्ध नहीं है।"
  ],
  fileUnavailable: [
    "The file link is not configured yet.",
    "ফাইলের লিংক এখনো সেট করা হয়নি।",
    "फ़ाइल लिंक अभी सेट नहीं है।"
  ],

  notifications: ["Notifications", "নোটিফিকেশন", "सूचनाएँ"],
  noNotifications: [
    "No notifications",
    "কোনো নোটিফিকেশন নেই",
    "कोई सूचना नहीं है"
  ],
  cancel: ["Cancel", "বাতিল করুন", "रद्द करें"],
  confirm: ["Confirm", "নিশ্চিত করুন", "पुष्टि करें"],
  close: ["Close", "বন্ধ করুন", "बंद करें"],
  saving: ["Saving…", "সেভ হচ্ছে…", "सेव हो रहा है…"],
  processing: ["Processing…", "প্রক্রিয়া চলছে…", "प्रक्रिया चल रही है…"],
  user: ["User", "ইউজার", "यूज़र"],
  unknownDate: ["Date unavailable", "তারিখ নেই", "तारीख उपलब्ध नहीं है"],

  loginChecking: [
    "Checking Telegram session…",
    "Telegram সেশন যাচাই হচ্ছে…",
    "Telegram सत्र जाँचा जा रहा है…"
  ],
  loginSigningIn: [
    "Signing in…",
    "লগইন হচ্ছে…",
    "साइन इन हो रहा है…"
  ],
  loadingContent: [
    "Loading content…",
    "কনটেন্ট লোড হচ্ছে…",
    "कॉन्टेंट लोड हो रहा है…"
  ],
  ready: ["Ready", "প্রস্তুত", "तैयार"],
  requestFailed: [
    "The request could not be completed.",
    "অনুরোধটি সম্পূর্ণ করা যায়নি।",
    "अनुरोध पूरा नहीं किया जा सका।"
  ],
  serverUnreachable: [
    "The server could not be reached. Check your connection.",
    "সার্ভারের সাথে সংযোগ হয়নি। ইন্টারনেট সংযোগ পরীক্ষা করুন।",
    "सर्वर से संपर्क नहीं हुआ। इंटरनेट कनेक्शन जाँचें।"
  ],
  sessionExpired: [
    "Your session expired. Close and reopen the Mini App.",
    "সেশনের মেয়াদ শেষ। Mini App বন্ধ করে আবার খুলুন।",
    "सत्र की अवधि समाप्त हो गई। Mini App बंद करके फिर खोलें।"
  ],
  accountBlocked: [
    "This account is blocked. Contact support.",
    "এই অ্যাকাউন্ট ব্লক করা হয়েছে। সহায়তার জন্য যোগাযোগ করুন।",
    "यह अकाउंट ब्लॉक है। सहायता से संपर्क करें।"
  ],
  actionUnavailable: [
    "This action is unavailable right now.",
    "এই কাজটি এখন করা যাচ্ছে না।",
    "यह काम अभी उपलब्ध नहीं है।"
  ],

  loadingProgress: [
    "Loading progress",
    "লোড হওয়ার অগ্রগতি",
    "लोड होने की प्रगति"
  ],
  openProfile: ["Open profile", "প্রোফাইল খুলুন", "प्रोफ़ाइल खोलें"],
  closeAnnouncement: [
    "Close announcement",
    "ঘোষণা বন্ধ করুন",
    "घोषणा बंद करें"
  ],
  accountStatistics: [
    "Account statistics",
    "অ্যাকাউন্টের পরিসংখ্যান",
    "अकाउंट के आँकड़े"
  ],
  promotions: ["Promotions", "প্রচার", "प्रचार"],
  previousBanner: ["Previous banner", "আগের ব্যানার", "पिछला बैनर"],
  nextBanner: ["Next banner", "পরের ব্যানার", "अगला बैनर"],
  bannerPages: ["Banner pages", "ব্যানারের পৃষ্ঠা", "बैनर पृष्ठ"],
  sortLinks: ["Sort links", "লিংক সাজান", "लिंक क्रम में लगाएँ"],
  mainNavigation: [
    "Main navigation",
    "মূল নেভিগেশন",
    "मुख्य नेविगेशन"
  ],
  taskProgress: ["Task progress", "টাস্কের অগ্রগতি", "टास्क की प्रगति"]
});

/* Freeze each translation row as well as the table. */
for (const row of Object.values(TEXTS)) {
  Object.freeze(row);
}

function normalizeLanguage(value) {
  const code = String(value || "")
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];

  return Object.hasOwn(LANGUAGE_INDEX, code) ? code : "en";
}

function readStoredLanguage() {
  try {
    const stored = globalThis.localStorage?.getItem(STORAGE_KEY);

    if (stored && Object.hasOwn(LANGUAGE_INDEX, stored)) {
      return stored;
    }
  } catch {
    // Storage can be unavailable in restricted browser contexts.
  }

  return null;
}

let currentLanguage = readStoredLanguage() || "en";
let textOverrides = Object.create(null);

export function getLanguage() {
  return currentLanguage;
}

function getTemplate(key, language) {
  const index = LANGUAGE_INDEX[language];
  const custom = textOverrides[key]?.[index];

  if (typeof custom === "string" && custom.trim()) {
    return custom;
  }

  const row = Object.hasOwn(TEXTS, key) ? TEXTS[key] : null;
  return row?.[index] ?? row?.[0] ?? String(key);
}

export function t(
  key,
  params = {},
  language = currentLanguage
) {
  const selectedLanguage = normalizeLanguage(language);
  const template = getTemplate(String(key), selectedLanguage);
  const values =
    params && typeof params === "object" ? params : {};

  return template.replace(
    /\{([a-zA-Z0-9_]+)\}/g,
    (match, name) => {
      if (!Object.hasOwn(values, name)) return match;

      const value = values[name];

      if (value === null || value === undefined) return "";
      return String(value);
    }
  );
}

/* -------------------------------------------------------------------------- */
/* DOM translation                                                            */
/* -------------------------------------------------------------------------- */

function defaultRoot() {
  return typeof document === "undefined" ? null : document;
}

function selectIncludingRoot(root, selector) {
  if (!root) return [];

  const elements = [];

  if (typeof root.matches === "function" && root.matches(selector)) {
    elements.push(root);
  }

  if (typeof root.querySelectorAll === "function") {
    elements.push(...root.querySelectorAll(selector));
  }

  return elements;
}

function elementParams(element) {
  const raw = element.getAttribute("data-i18n-params");

  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw);

    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

/*
 * Adds translation hooks for static elements in the supplied index.html.
 * Dynamic content should set its own data-i18n attributes.
 */
function addExistingHtmlHooks(root) {
  const hooks = [
    [".progress-ring", "data-i18n-aria-label", "loadingProgress"],
    ["#notification-button", "data-i18n-aria-label", "notifications"],
    ["#profile-shortcut", "data-i18n-aria-label", "openProfile"],
    ["#close-announcement", "data-i18n-aria-label", "closeAnnouncement"],
    ["#home-stats", "data-i18n-aria-label", "accountStatistics"],
    ["#banner-section", "data-i18n-aria-label", "promotions"],
    ["#banner-previous", "data-i18n-aria-label", "previousBanner"],
    ["#banner-next", "data-i18n-aria-label", "nextBanner"],
    ["#banner-dots", "data-i18n-aria-label", "bannerPages"],
    [".segmented-control", "data-i18n-aria-label", "sortLinks"],
    ["#home-skeleton", "data-i18n-aria-label", "loadingContent"],
    ["#referral-link", "data-i18n-aria-label", "yourReferralLink"],
    ["#floating-promos", "data-i18n-aria-label", "promotions"],
    ["#bottom-navigation", "data-i18n-aria-label", "mainNavigation"],
    ["#close-link-sheet", "data-i18n-aria-label", "close"],
    ["#close-verification-sheet", "data-i18n-aria-label", "close"],
    ["#close-notifications", "data-i18n-aria-label", "close"],
    [".task-progress-dots", "data-i18n-aria-label", "taskProgress"],
    [".virtual-coin-note", "data-i18n", "virtualCoinNote"],
    ["#coin-label", "data-i18n", "coins"],
    ["#ad-coin-label", "data-i18n", "coins"],
    ["#profile-coin-label", "data-i18n", "coins"]
  ];

  for (const [selector, attribute, key] of hooks) {
    for (const element of selectIncludingRoot(root, selector)) {
      if (!element.hasAttribute(attribute)) {
        element.setAttribute(attribute, key);
      }
    }
  }
}

export function applyTranslations(root = defaultRoot()) {
  if (!root) return;

  addExistingHtmlHooks(root);

  for (const element of selectIncludingRoot(root, "[data-i18n]")) {
    const key = element.getAttribute("data-i18n");

    if (key) {
      element.textContent = t(key, elementParams(element));
    }
  }

  const translatedAttributes = [
    ["data-i18n-placeholder", "placeholder"],
    ["data-i18n-aria-label", "aria-label"],
    ["data-i18n-title", "title"],
    ["data-i18n-alt", "alt"]
  ];

  for (const [source, target] of translatedAttributes) {
    for (const element of selectIncludingRoot(root, `[${source}]`)) {
      const key = element.getAttribute(source);

      if (key) {
        element.setAttribute(
          target,
          t(key, elementParams(element))
        );
      }
    }
  }

  /*
   * Template contents are separate DocumentFragments.
   * Translate them too so new clones use the selected language.
   */
  for (const template of selectIncludingRoot(root, "template")) {
    if (template.content) {
      applyTranslations(template.content);
    }
  }

  for (const select of selectIncludingRoot(root, "#language-select")) {
    select.value = currentLanguage;
  }

  if (
    typeof document !== "undefined" &&
    (root === document || root === document.documentElement)
  ) {
    document.documentElement.lang = currentLanguage;
    document.documentElement.dir = "ltr";
  }
}

/* -------------------------------------------------------------------------- */
/* Language changes and subscriptions                                         */
/* -------------------------------------------------------------------------- */

function notifySubscribers(reason) {
  const event = Object.freeze({
    language: currentLanguage,
    reason
  });

  for (const callback of subscribers) {
    try {
      callback(event);
    } catch {
      // One rendering subscriber must not prevent other updates.
    }
  }
}

function telegramCloudStorage() {
  try {
    const webApp = globalThis.Telegram?.WebApp;

    if (
      !webApp ||
      typeof webApp.isVersionAtLeast !== "function" ||
      !webApp.isVersionAtLeast("6.9")
    ) {
      return null;
    }

    return webApp.CloudStorage || null;
  } catch {
    return null;
  }
}

function saveLanguageLocally(language) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, language);
  } catch {
    // The current session still retains the selected language.
  }
}

function saveLanguageToTelegram(language) {
  const storage = telegramCloudStorage();

  if (typeof storage?.setItem !== "function") return;

  try {
    storage.setItem(CLOUD_KEY, language, () => {});
  } catch {
    // Local persistence remains available when Telegram storage fails.
  }
}

export function setLanguage(
  language,
  {
    persist = true,
    syncTelegram = true,
    root = defaultRoot()
  } = {}
) {
  currentLanguage = normalizeLanguage(language);

  if (persist) {
    saveLanguageLocally(currentLanguage);
  }

  if (syncTelegram) {
    saveLanguageToTelegram(currentLanguage);
  }

  applyTranslations(root);
  notifySubscribers("language");

  return currentLanguage;
}

export function onLanguageChange(callback) {
  if (typeof callback !== "function") {
    throw new TypeError("Language subscriber must be a function.");
  }

  subscribers.add(callback);

  return () => {
    subscribers.delete(callback);
  };
}

/*
 * Restore a previously chosen Telegram language only when no local
 * preference exists. Telegram's account language is not used as the default.
 */
export async function restoreTelegramLanguage() {
  if (readStoredLanguage()) return currentLanguage;

  const storage = telegramCloudStorage();

  if (typeof storage?.getItem !== "function") {
    return currentLanguage;
  }

  return new Promise((resolve) => {
    let settled = false;
    let timeoutId;

    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      resolve(value);
    };

    timeoutId = setTimeout(() => finish(currentLanguage), 1500);

    try {
      storage.getItem(CLOUD_KEY, (error, value) => {
        if (settled) return;

        /*
         * A user might select a language while this request is pending.
         * Do not overwrite that newer local choice.
         */
        if (
          !error &&
          !readStoredLanguage() &&
          typeof value === "string" &&
          Object.hasOwn(LANGUAGE_INDEX, value)
        ) {
          setLanguage(value, {
            persist: true,
            syncTelegram: false
          });
        }

        finish(currentLanguage);
      });
    } catch {
      finish(currentLanguage);
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Admin text overrides                                                       */
/* -------------------------------------------------------------------------- */

export function setTextOverrides(
  overrides = {},
  { root = defaultRoot() } = {}
) {
  const next = Object.create(null);

  if (
    overrides &&
    typeof overrides === "object" &&
    !Array.isArray(overrides)
  ) {
    for (const key of Object.keys(TEXTS)) {
      if (!Object.hasOwn(overrides, key)) continue;

      const value = overrides[key];
      let row;

      if (Array.isArray(value)) {
        row = value.slice(0, 3);
      } else if (value && typeof value === "object") {
        row = [value.en, value.bn, value.hi];
      } else {
        continue;
      }

      next[key] = [0, 1, 2].map((index) => {
        const text = row[index];
        return typeof text === "string" && text.trim()
          ? text
          : "";
      });
    }
  }

  textOverrides = next;
  applyTranslations(root);
  notifySubscribers("texts");
}

export function getTextKeys() {
  return Object.keys(TEXTS);
}

export function getDefaultTexts() {
  return Object.fromEntries(
    Object.entries(TEXTS).map(([key, row]) => [
      key,
      {
        en: row[0],
        bn: row[1],
        hi: row[2]
      }
    ])
  );
}
