import globals from 'globals';

const gasGlobals = {
  AppUtils: 'readonly',
  BatchRunner: 'readonly',
  WebApp: 'readonly',
  Webhook: 'readonly',
  SpreadsheetApp: 'readonly',
  DriveApp: 'readonly',
  GmailApp: 'readonly',
  MailApp: 'readonly',
  CalendarApp: 'readonly',
  DocumentApp: 'readonly',
  FormApp: 'readonly',
  SlidesApp: 'readonly',
  ScriptApp: 'readonly',
  PropertiesService: 'readonly',
  CacheService: 'readonly',
  LockService: 'readonly',
  Utilities: 'readonly',
  UrlFetchApp: 'readonly',
  ContentService: 'readonly',
  HtmlService: 'readonly',
  Session: 'readonly',
  Logger: 'readonly',
  Browser: 'readonly',
  Maps: 'readonly',
  XmlService: 'readonly',
  Charts: 'readonly',
  console: 'readonly',
};

export default [
  {
    ignores: ['node_modules/**', '.clasp.json', '**/*.html'],
  },
  {
    files: ['**/*.gs', '**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: Object.assign({}, globals.browser, gasGlobals),
    },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          caughtErrors: 'none',
          varsIgnorePattern:
            '^(AppUtils|BatchRunner|WebApp|Webhook|doGet|doPost|getDashboardData|saveNote|runDailySheetSync|resumeDailySheetSync|resetDailySheetSync_)$',
        },
      ],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      eqeqeq: ['error', 'always'],
      'no-console': 'off',
      'no-var': 'off',
    },
  },
  {
    files: ['**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: Object.assign({}, globals.node),
    },
    rules: {
      'no-undef': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      eqeqeq: ['error', 'always'],
    },
  },
];
