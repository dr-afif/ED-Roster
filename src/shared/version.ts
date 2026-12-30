declare const __APP_VERSION__: string | undefined;
declare const __APP_COMMIT_SHA__: string | undefined;
declare const __APP_BUILD_TIME__: string | undefined;

export const APP_VERSION =
  typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__ ? __APP_VERSION__ : '2.3.0';

export const APP_COMMIT_SHA =
  typeof __APP_COMMIT_SHA__ !== 'undefined' && __APP_COMMIT_SHA__ ? __APP_COMMIT_SHA__ : 'dev';

export const APP_BUILD_TIME =
  typeof __APP_BUILD_TIME__ !== 'undefined' && __APP_BUILD_TIME__ ? __APP_BUILD_TIME__ : '';

export const APP_VERSION_LABEL =
  APP_COMMIT_SHA && APP_COMMIT_SHA !== 'dev'
    ? `v${APP_VERSION} · ${APP_COMMIT_SHA}`
    : `v${APP_VERSION}`;

export const APP_BUILD_LABEL = APP_BUILD_TIME
  ? `Built ${APP_BUILD_TIME.replace('T', ' ').slice(0, 16)} UTC`
  : null;

export const APP_BUILD_TOOLTIP = APP_BUILD_LABEL
  ? `ED Roster ${APP_VERSION_LABEL} · ${APP_BUILD_LABEL}`
  : `ED Roster ${APP_VERSION_LABEL}`;
