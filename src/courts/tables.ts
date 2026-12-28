/** How each court prints the shared table. Every one has been checked against that court's real lists. */

import type { Table } from './table-parser.ts';

export const ANDHRA: Table = {
  columns: [[64, 169, 273, 378, 483], [59, 166, 273, 380, 487]],
  itemBefore: 56,
  heading: /^COURT NO\.?\s*\d+/i,
  room: /^COURT NO\.?\s*(\d+)/i,
  skip: /^Page \d+ of \d+$|^SNO CASE PARTY|along with \d+(?:\.\d+)?$/i,
  footer: 30,
  remark: /^IA \d/i,
};

export const CALCUTTA: Table = {
  columns: [[70, 205, 428], [71, 184, 371], [66, 181, 369], [69, 178, 367]],
  measure: true,
  itemBefore: 60,
  heading: /^COURT NO\.?\s*\S+$/i,
  room: /^COURT NO\.?\s*(\S+)$/i,
  skip: /^DAILY CAUSELIST COURT NO|^Page \d+ Of \d+$|^\(Bench ID/i,
  footer: 30,
  note: /^IA NO\b/i,
  remark: /^\(PART/i,
};

export const CHHATTISGARH: Table = {
  columns: [[61, 163, 345, 453]],
  itemBefore: 56,
  heading: /^(?:MON|TUES|WEDNES|THURS|FRI|SATUR|SUN)DAY,? THE \d/i,
  room: /^(?:THE )?(CHIEF JUSTICE'S COURT)$|^COURT NO\.?\s*"?([^"]+?)"?$/i,
  skip: /^Print$|^SNo Case No/i,
  note: /^\* ?\[|^TIED UP/i,
  remark: /^\(Live Stream/i,
};

export const GAUHATI: Table = {
  columns: [[42, 184, 355, 468], [41, 177, 349, 462]],
  itemBefore: 36,
  heading: /^BEFORE:?$/i,
  room: /^COURT NO:?\s*(.+)$/i,
  skip: /^-{10,}$|^\d+\/\d+$|^Sr\.? ?No\.? Case Number/i,
  note: /^={5,}|LEAVE NOTE/i,
  remark: /^FIXED\b/i,
};

export const JAMMU_KASHMIR: Table = {
  // Words are placed one by one, so only the party's column tells the layouts apart.
  columns: [[61, 190, 372], [61, 195, 372], [61, 201, 372]],
  itemBefore: 50,
  heading: /^BENCH NO\.?\s*:/i,
  room: /^BENCH NO\.?\s*:\s*(.+)$/i,
  pageRoom: /^Court - (\d+)/i,
  skip: /^Court - \d|^Page No|^\*+$|^-+$|^(?:REGULAR|SUPPLEMENTARY|FOR)\b.*\d{4}\)?$/i,
};

export const JHARKHAND: Table = {
  columns: [[68, 176, 331, 455]],
  itemBefore: 50,
  heading: /^COURT NO\.?\s*\d+$/i,
  room: /^COURT NO\.?\s*(\d+)$/i,
  skip: /^DAILY CAUSELIST COURT NO|^C-\S+ \d+ DAILY/i,
  footer: 45,
  note: /^(?:IA NO|SUBJECT|ACT|Targeted Case|Subordinate Court)\b|^\*{5}/i,
};

export const ORISSA: Table = {
  columns: [[109, 258, 380], [109, 249, 373]],
  itemBefore: 100,
  heading: /^(?:CHIEF JUSTICE'?S COURT|COURT NO)\b/i,
  room: /^(?:(CHIEF JUSTICE'?S COURT)|COURT NO\.?\s*-?\s*([IVXL\d]+))/i,
  // Its registry's notes under a case name other people's cases.
  remark: /^\[ ?OD/i,
};

export const SIKKIM: Table = {
  columns: [[81, 199, 327, 436]],
  itemBefore: 70,
  heading: /^BEFORE:?$/i,
  room: /^COURT NO\s*-?\s*(.+)$/i,
  skip: /^Sr\. No\. Case Number/i,
};

export const ALLAHABAD: Table = {
  columns: [[116, 235, 366, 483], [114, 234, 366, 480]],
  itemBefore: 72,
  // Beside each item: a code for its stage.
  ignore: [72, 112],
  heading: /^Court No\s*-?\s*\d+$/i,
  room: /^Court No\s*-?\s*(\d+)$/i,
  skip: /^Sr\.No\. Case Detail|^Page \d+ of \d+$|^\d{2}-\d{2}-\d{4} Court No/i,
  // It lists earlier cases from the same FIR, which are other people's.
  note: /^-?Details of Cases|^Crime No\b|^\.{20}/i,
  remark: /^(?:Notice No|(?:Case )?Decided)/i,
};

/** The same court's other seat, with a layout of its own. */
export const LUCKNOW: Table = {
  columns: [[96, 192, 314, 437]],
  itemBefore: 60,
  // Beside each item: a code for its stage, "With", or the application's number.
  ignore: [66, 94],
  heading: /^\d{2}-\d{2}-\d{4} AT \d/i,
  room: /^\(\s*(?:Court No\.?\s*-?\s*(\d+)|(Registrar\b[^)]*?Court(?:\s*-\s*\d+)?))/i,
  skip: /^Sr\. No\. Case No|Court No\.->|^AT \d+:\d+ [AP]M$/i,
  section: /\(From Sr\.No\. \d+ To Sr\.No\. \d+\)$/i,
  mainCase: /^High Court No\.?:\s*(\S+)$/i,
  note: /^-{20}|^Lower Court Case No|^Details of Cases|^\(Subject to further|^Crime No\b/i,
  remark: /^(?:Notice No|(?:Case )?Decided)/i,
};

export const KERALA: Table = {
  columns: [[89, 229, 354]],
  itemBefore: 60,
  heading: /^Before:?$/i,
  room: /^COURT NO\.?\s*(\S+)/i,
  noStage: true,
  skip: /Court No\. .*\bFor \w+day|^\S+ COURT CAUSELIST$|^Sr\.No\. Case Number|^X=+X/i,
  footer: 35,
  remark: /^(?:ONLINE|OFFLINE|HYBRID)\b/i,
};

export const MADRAS: Table = {
  columns: [[69, 207, 385], [69, 171, 349], [69, 222, 400]],
  itemBefore: 60,
  heading: /^THE HON'?BLE (?:CHIEF JUSTICE|(?:MR|MRS|MS|DR|THIRU|TMT)\b.*JUSTICE)/i,
  // Judges also sit in chambers, which the list says instead of a number.
  room: /^COURT NO\.?\s*(\S+)|^[([]\s*SITTING IN\b.*\b(CHAMBERS)\b/i,
  judgesFirst: true,
  skip: /^\d+$/,
};

export const PUNJAB_HARYANA: Table = {
  columns: [[154, 286, 503], [156, 303, 489], [168, 284, 471]],
  measure: true,
  bracketNotes: true,
  noStage: true,
  itemBefore: 45,
  // The district, and a mark for a matter heard by video.
  ignore: [45, 145],
  heading: /\bFOR THE \w+DAY DATED\b/i,
  room: /\bCR NO\s*(\d+)/i,
};

export const UTTARAKHAND: Table = {
  columns: [[66, 175, 371, 475]],
  itemBefore: 60,
  heading: /^(?:DAILY|WEEKLY|SUPPLEMENTARY|SPECIAL|FINAL|ADVANCE)\b.*(?:CAUSE ?LIST|SUPPLEMENTARY)/i,
  room: /^(?:(CHIEF JUSTICE COURT|REGISTRAR.*)|COURT(?: ROOM)?\s*(?:NO|NUMBER)?\.?\s*-?\s*(\d+))$/i,
  skip: /^Page \d+ of \d+|^SNo\. Case Number|^Advocate Advocate$/i,
  footer: 12,
  note: /^={5,}/,
  // Applications are listed above their case as well as below it.
  remark: /^(?:WITH$|IN$|(?:CONNECTED )?WITH$|IA\/\d|NOTE\b)/i,
  resume: /^(?!IA\/)[A-Z]+\/\d+\/\d{4}/,
};

/** The layouts the shared eCourts software prints. */
const ECOURTS_SKIP = /CAUSELIST COURT NO\b.*-\s*FOR\b|^Sr\.? (?:No\.? )?CASE N|^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}|^\d+\/\d+$/i;

export const BOMBAY: Table = {
  columns: [[71, 198, 386], [71, 173, 325, 447], [82, 181, 323, 456], [58, 114, 310, 436]],
  measure: true,
  itemBefore: 62,
  heading: /^(?:HIGH COURT OF BOMBAY|BOMBAY HIGH ?COURT$)/i,
  room: /^COURT NO\.?\s*(\S+(?:\s+Annex)?)/i,
  skip: new RegExp(`${ECOURTS_SKIP.source}|^\\(?(?:AT )?\\d{1,2}[.:]\\d{2}|^\\(?AT \\d|^(?:DIVISION|SINGLE)(?: BENCH)?$|^For \\w+day The\\b|^-{10,}`, 'i'),
  footer: 32,
  note: /^(?:REMARK|NOTE)\b\s*:?|^-- ?OBJECTION|^E-?FILING/i,
  remark: /^\(?(?:CNR|AMH)|^E-?FILING/i,
};

export const PATNA: Table = {
  columns: [[70, 172, 322], [71, 173, 325, 447], [69, 163, 304, 417]],
  itemBefore: 62,
  heading: /^PATNA HIGH COURT$/i,
  room: /^COURT NO\.?\s*(\S+)$/i,
  skip: ECOURTS_SKIP,
  footer: 32,
  note: /^IA NO\b/i,
  remark: /\b(?:BAIL|STAY|CONDONATION|SUSPENSION)\b/i,
};

export const RAJASTHAN: Table = {
  columns: [[52, 157, 332, 466]],
  itemBefore: 45,
  heading: /^RAJASTHAN HIGH COURT/i,
  room: /^COURT NO\s*:?\s*(\S+)$|^(?:THE )?(CHIEF JUSTICE COURT)$/i,
  skip: /^S\.No\. Case Type|^Page \d+|^ROSTER:|^\w+DAY DATED\b|^(?:DAILY|SUPPLEMENTARY|WEEKLY)\b.*CAUSELIST/i,
  footer: 32,
  // Its URN is the same case's number in an older series.
  remark: /^URN\b/i,
};

export const MEGHALAYA: Table = {
  columns: [[96, 211, 335, 440]],
  itemBefore: 85,
  heading: /^HIGH COURT OF MEGHALAYA$/i,
  room: /^COURT ROOM\s*"?\s*([^"]+?)\s*"?$/i,
  skip: /^\d+\/\d+$|^Sr\. No\. Case Number/i,
  footer: 32,
  note: /^Remarks\s*:/i,
};

export const MANIPUR: Table = {
  // The petitioner's advocates start anywhere from 313 to 322.
  columns: [[71, 192, 316, 433]],
  itemBefore: 62,
  heading: /^\[?CAUSELIST FOR|^COURT NO\s*-/i,
  room: /^COURT NO\s*-?\s*(\S+)$/i,
  skip: /^\d+\/\d+$/,
  footer: 32,
  remark: /^(?:FOR|FIXED|AGAINST|DATED|STAY|IMPUNGED)\b/i,
};

export const TRIPURA: Table = {
  columns: [[67, 170, 323, 434]],
  itemBefore: 60,
  heading: /^HIGH COURT OF TRIPURA$/i,
  room: /^\(?Court No\.?\s*(\S+?)\s*\)?$/i,
  skip: /^\d+\/\d+$/,
  footer: 32,
  remark: /^(?:I\.?A\b|Petition|FIXED|Stay)/i,
};
