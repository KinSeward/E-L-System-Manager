import { config } from './config';

// Every ID below is the value that was previously hardcoded inline across the bot.

export const GUILD_ID = config.guildId;

export const ROBLOX_GROUP_ID = 33827364;
export const MAIN_GROUP_ID = 33161058;
/** Lowest main-group rank that keeps synced roles: 2 = Intern (Member/Test Subject are 1). */
export const MAIN_GROUP_MIN_RANK = 2;
/** Main-group Staff rank. The main group sets it itself; the bot only watches who gains and loses it (src/lib/mainStaff.ts). */
export const MAIN_GROUP_STAFF_RANK = 3;

export const ROLES = {
  EL: '1213878454865502258',
  HR: '1269329264734375988',
  SUSPENDED: '1213872075731767369',
  TRAINEE: '1213872074410434611',
  /** May review build logs in addition to HR. */
  BUILD_LOG_REVIEWER: '1213872070514188338',
  NITRO_BOOSTER: '1244848461489246210',
  IMAGE_PERMS: '1273782901770813532',
  HIGH_STAKES: '1381608811281776740',
  ENGINEER_OF_THE_MONTH: '1279591432776319049',
} as const;

/** Roles allowed to run the /admin subcommands. */
export const ADMIN_ROLE_IDS: readonly string[] = ['1213872066261159966', '1213874030591873096', '1399873280239992862'];

export const CHANNELS = {
  /** Transaction/audit log; also receives the boot notice. */
  TRANSACTIONS: '1570918178434056222',
  NOTICES: '1260207176157237258',
  DATABASE_REFRESH: '1570918178434056222',
  BOOSTS: '1384602823261683823',
  SHOP_LOG: '1570918178434056222',
  BUILD_LOG_REVIEW: '1484877119065686056',
  TOKEN_LOG_REVIEW: '1484873529584390255',
  //TOKEN_LOG_ARCHIVE: '1570918178434056222', -- NO LONGER USED; TOKEN LOGS ARE NOW POSTED DIRECTLY TO THE ACTUAL TOKEN LOGS CHANNEL, WHICH IS PUBLIC AND LOGS EVERYTHING ANYWAY
  TRAINEE_EXAM_RESULTS: '1537941732644225105',
  VERIFICATION: '1486079452143288512',
  /** Automatic promotions from the application exams. */
  PROMOTIONS: '1269321190842040392',
  /** Written exam sections waiting for HR to press Pass/Fail. Currently the promotions channel; point it elsewhere if preferred. */
  EXAM_REVIEW: '1269321190842040392',
  /** Server rules and the Information Hub (the server-info panel). */
  INFORMATION: '1204106627574399036',
} as const;

/** Pinged by the boot notice; exempt from casino bet limits. */
export const OWNER_USER_ID = '473139082227220480';

export const DEVELOPER_USER_IDS: readonly string[] = [OWNER_USER_ID, '471040217030328320', '746948200543420437'];

export const GROUP_ICON_URL =
  'https://cdn.discordapp.com/attachments/722883256110022707/1269480354922631188/Group_Icon.png?ex=66b03736&is=66aee5b6&hm=7ef0cbe89b92599e016fe79990c00cd8bcb20c3a37d86a1137cbb695b2009103&';

export const CHIPS_ICON_URL =
  'https://cdn.discordapp.com/attachments/1269336572428550165/1379125815337287842/chips.png?ex=683f1a81&is=683dc901&hm=ebb1bba043ba58f4090375561761a2d457fc495343da9de09e793675fd5b6392&';
