export interface LanguageOption {
  code: string;
  name: string;
  nativeName: string;
  bcp47: string;
  rtl?: boolean;
}

export const AUTO_DETECT_LANGUAGE: LanguageOption = {
  code: 'auto',
  name: 'Auto-Detect (50+ Languages)',
  nativeName: 'Auto',
  bcp47: 'en-US',
};

export const SUPPORTED_LANGUAGES: readonly LanguageOption[] = [
  { code: 'en', name: 'English', nativeName: 'English', bcp47: 'en-US' },
  { code: 'zh', name: 'Chinese (Mandarin)', nativeName: '中文 (普通话)', bcp47: 'zh-CN' },
  { code: 'yue', name: 'Chinese (Cantonese)', nativeName: '粵語', bcp47: 'zh-HK' },
  { code: 'ms', name: 'Bahasa Melayu', nativeName: 'Bahasa Melayu', bcp47: 'ms-MY' },
  { code: 'id', name: 'Bahasa Indonesia', nativeName: 'Bahasa Indonesia', bcp47: 'id-ID' },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', bcp47: 'ta-IN' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', bcp47: 'hi-IN' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', bcp47: 'ja-JP' },
  { code: 'ko', name: 'Korean', nativeName: '한국어', bcp47: 'ko-KR' },
  { code: 'th', name: 'Thai', nativeName: 'ไทย', bcp47: 'th-TH' },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', bcp47: 'vi-VN' },
  { code: 'tl', name: 'Tagalog / Filipino', nativeName: 'Filipino', bcp47: 'fil-PH' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', bcp47: 'es-ES' },
  { code: 'fr', name: 'French', nativeName: 'Français', bcp47: 'fr-FR' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', bcp47: 'de-DE' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', bcp47: 'ar-SA', rtl: true },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', bcp47: 'pt-BR' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', bcp47: 'ru-RU' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', bcp47: 'it-IT' },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands', bcp47: 'nl-NL' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', bcp47: 'tr-TR' },
  { code: 'pl', name: 'Polish', nativeName: 'Polski', bcp47: 'pl-PL' },
  { code: 'sv', name: 'Swedish', nativeName: 'Svenska', bcp47: 'sv-SE' },
  { code: 'no', name: 'Norwegian', nativeName: 'Norsk', bcp47: 'nb-NO' },
  { code: 'da', name: 'Danish', nativeName: 'Dansk', bcp47: 'da-DK' },
  { code: 'fi', name: 'Finnish', nativeName: 'Suomi', bcp47: 'fi-FI' },
  { code: 'el', name: 'Greek', nativeName: 'Ελληνικά', bcp47: 'el-GR' },
  { code: 'cs', name: 'Czech', nativeName: 'Čeština', bcp47: 'cs-CZ' },
  { code: 'hu', name: 'Hungarian', nativeName: 'Magyar', bcp47: 'hu-HU' },
  { code: 'ro', name: 'Romanian', nativeName: 'Română', bcp47: 'ro-RO' },
  { code: 'uk', name: 'Ukrainian', nativeName: 'Українська', bcp47: 'uk-UA' },
  { code: 'he', name: 'Hebrew', nativeName: 'עברית', bcp47: 'he-IL', rtl: true },
  { code: 'fa', name: 'Persian', nativeName: 'فارسی', bcp47: 'fa-IR', rtl: true },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو', bcp47: 'ur-PK', rtl: true },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', bcp47: 'bn-IN' },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', bcp47: 'te-IN' },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी', bcp47: 'mr-IN' },
  { code: 'ml', name: 'Malayalam', nativeName: 'മലയാളം', bcp47: 'ml-IN' },
  { code: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ', bcp47: 'kn-IN' },
  { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી', bcp47: 'gu-IN' },
  { code: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', bcp47: 'pa-IN' },
  { code: 'my', name: 'Burmese', nativeName: 'မြန်မာဘာသာ', bcp47: 'my-MM' },
  { code: 'km', name: 'Khmer', nativeName: 'ភាសាខ្មែរ', bcp47: 'km-KH' },
  { code: 'lo', name: 'Lao', nativeName: 'ລາວ', bcp47: 'lo-LA' },
  { code: 'si', name: 'Sinhala', nativeName: 'සිංහල', bcp47: 'si-LK' },
  { code: 'ne', name: 'Nepali', nativeName: 'नेपाली', bcp47: 'ne-NP' },
  { code: 'sw', name: 'Swahili', nativeName: 'Kiswahili', bcp47: 'sw-KE' },
  { code: 'ca', name: 'Catalan', nativeName: 'Català', bcp47: 'ca-ES' },
  { code: 'hr', name: 'Croatian', nativeName: 'Hrvatski', bcp47: 'hr-HR' },
  { code: 'sk', name: 'Slovak', nativeName: 'Slovenčina', bcp47: 'sk-SK' },
  { code: 'bg', name: 'Bulgarian', nativeName: 'Български', bcp47: 'bg-BG' },
  { code: 'sr', name: 'Serbian', nativeName: 'Српски', bcp47: 'sr-RS' },
  { code: 'lt', name: 'Lithuanian', nativeName: 'Lietuvių', bcp47: 'lt-LT' },
  { code: 'lv', name: 'Latvian', nativeName: 'Latviešu', bcp47: 'lv-LV' },
  { code: 'et', name: 'Estonian', nativeName: 'Eesti', bcp47: 'et-EE' },
  { code: 'sl', name: 'Slovenian', nativeName: 'Slovenščina', bcp47: 'sl-SI' },
];

export function getLanguageByCode(code: string): LanguageOption {
  if (code === 'auto') {
    return AUTO_DETECT_LANGUAGE;
  }
  return (
    SUPPORTED_LANGUAGES.find((lang) => lang.code === code) ?? {
      code,
      name: code.toUpperCase(),
      nativeName: code.toUpperCase(),
      bcp47: code,
    }
  );
}
