/**
 * The courts the tracker knows.
 *
 * `causeList` courts have a reader in sources.ts. `orders` courts
 * are on the shared High Courts portal, whose captcha the advocate types.
 * A court is only marked once its reader has been run against its real files.
 */

export interface Court {
  id: string;
  name: string;
  causeList: boolean;
  orders: boolean;
  /** Case types as its lists print them, commonest first, and what they stand for. */
  types: readonly CaseType[];
  /** Its seats, where each numbers its cases separately. */
  seats: readonly string[];
  /** Lists it publishes that Peshi does not read: one seat's, or all of them. */
  unread?: { seat: string | null; why: string; page: string };
}

/** The meaning is empty where the court does not say. */
export type CaseType = readonly [printed: string, meaning: string];

const SUPREME_COURT_TYPES: readonly CaseType[] = [
  ['SLP(C)', 'Special Leave Petition (Civil)'], ['SLP(Crl)', 'Special Leave Petition (Criminal)'],
  ['Diary', 'Diary number, before registration'], ['C.A.', 'Civil Appeal'], ['Crl.A.', 'Criminal Appeal'],
  ['W.P.(C)', 'Writ Petition (Civil)'], ['W.P.(Crl.)', 'Writ Petition (Criminal)'],
  ['T.P.(C)', 'Transfer Petition (Civil)'], ['T.P.(Crl.)', 'Transfer Petition (Criminal)'],
  ['CONMT.PET.(C)', 'Contempt Petition (Civil)'], ['CONMT.PET.(Crl.)', 'Contempt Petition (Criminal)'],
  ['MA', 'Miscellaneous Application'], ['R.P.(C)', 'Review Petition (Civil)'], ['T.C.(C)', 'Transferred Case (Civil)'],
  ['ARBIT. PETITION', 'Arbitration Petition'], ['ORGNL.SUIT', 'Original Suit'], ['SMW(C)', 'Suo Motu Writ (Civil)'],
];

const DELHI_TYPES: readonly CaseType[] = [
  ['W.P.(C)', 'Writ Petition (Civil)'], ['W.P.(CRL)', 'Writ Petition (Criminal)'], ['CRL.M.C.', 'Criminal Misc. Case'],
  ['BAIL APPLN.', 'Bail Application'], ['CRL.A.', 'Criminal Appeal'], ['CONT.CAS(C)', 'Contempt Case (Civil)'],
  ['CONT.CAS.(CRL)', 'Contempt Case (Criminal)'], ['RFA', 'Regular First Appeal'], ['RFA(COMM)', 'Regular First Appeal (Commercial)'],
  ['CM(M)', 'Civil Misc. (Main)'], ['MAC.APP.', 'Motor Accident Claims Appeal'], ['MAT.APP.(F.C.)', 'Matrimonial Appeal (Family Court)'],
  ['LPA', 'Letters Patent Appeal'], ['FAO', 'First Appeal from Order'], ['FAO (COMM)', 'First Appeal from Order (Commercial)'],
  ['RSA', 'Regular Second Appeal'], ['CS(OS)', 'Civil Suit (Original Side)'], ['CS(COMM)', 'Civil Suit (Commercial)'],
  ['O.M.P. (COMM)', 'Arbitration: challenge to an award (Commercial)'], ['O.M.P.(I) (COMM.)', 'Arbitration: interim measures (Commercial)'],
  ['OMP (ENF.) (COMM.)', 'Arbitration: enforcement (Commercial)'], ['ARB. A. (COMM.)', 'Arbitration Appeal (Commercial)'],
  ['CRL.REV.P.', 'Criminal Revision Petition'], ['CRL.REV.P.(NI)', 'Criminal Revision (Negotiable Instruments)'],
  ['CRL.REV.P.(MAT.)', 'Criminal Revision (Matrimonial)'], ['CRL.L.P.', 'Criminal Leave Petition'],
  ['TR.P.(C.)', 'Transfer Petition (Civil)'], ['LA.APP.', 'Land Acquisition Appeal'],
];

const GUJARAT_TYPES: readonly CaseType[] = [
  ['SCA', 'Special Civil Application'], ['CR.MA', 'Criminal Misc. Application'], ['SCR.A', 'Special Criminal Application'],
  ['FA', 'First Appeal'], ['CR.A', 'Criminal Appeal'], ['CR.RA', 'Criminal Revision Application'], ['SA', 'Second Appeal'],
  ['CA', 'Civil Application'], ['CRA', 'Civil Revision Application'], ['MCA', 'Misc. Civil Application'],
  ['TAXAP', 'Tax Appeal'], ['LPA', 'Letters Patent Appeal'], ['AO', 'Appeal from Order'], ['ARBI.P', 'Arbitration Petition'],
  ['COMA', 'Company Application'], ['COMP', 'Company Petition'], ['WPPIL', 'Writ Petition (PIL)'], ['X-OBJ', 'Cross Objection'],
];

/** What case types stand for, by their letters, where every High Court means the same by them. */
const MEANINGS: Record<string, string> = {
  WP: 'Writ Petition', WPC: 'Writ Petition (Civil)', WPCRL: 'Writ Petition (Criminal)', WPCR: 'Writ Petition (Criminal)', WPPIL: 'Writ Petition (PIL)',
  WA: 'Writ Appeal', LPA: 'Letters Patent Appeal', PIL: 'Public Interest Litigation', CWP: 'Civil Writ Petition', CRWP: 'Criminal Writ Petition',
  FA: 'First Appeal', SA: 'Second Appeal', RFA: 'Regular First Appeal', RSA: 'Regular Second Appeal', FAO: 'First Appeal from Order',
  CRP: 'Civil Revision Petition', CRLA: 'Criminal Appeal', CRLP: 'Criminal Petition', CRLPET: 'Criminal Petition', CRLMC: 'Criminal Misc. Case',
  CRLRC: 'Criminal Revision Case', CRLOP: 'Criminal Original Petition', HCP: 'Habeas Corpus Petition', MACMA: 'Motor Accident Civil Misc. Appeal',
  MACAPP: 'Motor Accident Claims Appeal', CMA: 'Civil Misc. Appeal', BAILAPPLN: 'Bail Application', BAILAPP: 'Bail Application',
  CONTCASC: 'Contempt Case (Civil)', ARBP: 'Arbitration Petition', AB: 'Anticipatory Bail', BA: 'Bail Application',
};

/** "WP(C); CC=Contempt Case": types as printed, with what they stand for where the table above does not say. */
const types = (list: string): CaseType[] => list.split(';').filter(Boolean).map((t) => {
  const [printed = '', meaning] = t.trim().split('=');
  return [printed, meaning ?? MEANINGS[printed.toUpperCase().replace(/[^A-Z]/g, '')] ?? ''];
});

const highCourt = (id: string, name: string, list = '', more: Partial<Court> = {}): Court =>
  ({ id, name, causeList: true, orders: true, types: types(list), seats: [], ...more });

export const COURTS: readonly Court[] = [
  { id: 'SUPREME_COURT', name: 'Supreme Court of India', causeList: true, orders: false, types: SUPREME_COURT_TYPES, seats: [] },
  highCourt('DELHI_HC', 'Delhi High Court', '', { types: DELHI_TYPES }),
  highCourt('ALLAHABAD_HC', 'Allahabad High Court',
    'WRIC=Writ C; WRIA=Writ A; WRIB=Writ B; WTAX=Writ Tax; BAIL=Bail Application; ABAIL=Anticipatory Bail; CRLA; CRLR=Criminal Revision; CRLP=Criminal Misc. Writ Petition; NABAIL; FAFO=First Appeal from Order; SPLA=Special Appeal; SAPL=Second Appeal; CAPL; ARPL; JAPL=Jail Appeal; BAILC; CMRA',
    { seats: ['Allahabad', 'Lucknow'] }),
  highCourt('ANDHRA_PRADESH_HC', 'Andhra Pradesh High Court', 'WP; CRLP; CC=Contempt Case; WA; CRLA; MACMA; SA; CRLRC; CRP; AS=Appeal Suit; TRCMP; TRCRLP; WP(PIL); ITTA=Income Tax Appeal'),
  highCourt('BOMBAY_HC', 'Bombay High Court',
    'WP; WP(L)=Writ Petition (Lodging); WP(ST)=Writ Petition (Stamp); PIL; FA; SA; APEAL=Criminal Appeal; APL=Criminal Application; BA; ABA=Anticipatory Bail Application; IA=Interim Application; ITA=Income Tax Appeal; RPW=Review Petition; CAF',
    { seats: ['Mumbai', 'Nagpur', 'Aurangabad', 'Goa', 'Kolhapur'] }),
  highCourt('CALCUTTA_HC', 'Calcutta High Court', 'WPA=Writ Petition; WPA(P)=Writ Petition (PIL); MAT; CO=Civil Order; CRR=Criminal Revision; CRM(M)=Criminal Misc. (bail); CRM(A)=Criminal Misc. (anticipatory bail); CRM(NDPS); CRA=Criminal Appeal; CRA(DB); CRA(SB); FMA; FMAT; FA; FAT; SA; SAT; CPAN=Contempt; RVW=Review; WPLRT; WP.ST; WP.CT; WPO',
    { seats: ['Kolkata', 'Jalpaiguri', 'Port Blair'] }),
  highCourt('CHHATTISGARH_HC', 'Chhattisgarh High Court', 'MCRC=Bail Application; MCRCA=Anticipatory Bail; WPC; WPS=Writ Petition (Service); WP227=Writ Petition (Article 227); WA; CRMP=Criminal Misc. Petition; CRA=Criminal Appeal; CRR=Criminal Revision; CONT=Contempt; MAC=Motor Accident Claim Appeal; MCC; FA; SA'),
  highCourt('GAUHATI_HC', 'Gauhati High Court', 'WP(C); W.P.(Crl.); WA; PIL; Bail Appln.; AB; Crl.Pet.; Crl.A.; Crl.Rev.P.=Criminal Revision Petition; CRP(IO); Cont.Cas(C); I.A.(Civil); I.A.(Crl.); MACApp.; RSA; Tr.P.(C).=Transfer Petition (Civil)',
    { seats: ['Guwahati', 'Kohima', 'Aizawl', 'Itanagar'] }),
  highCourt('GUJARAT_HC', 'Gujarat High Court', '', { types: GUJARAT_TYPES }),
  highCourt('HIMACHAL_PRADESH_HC', 'Himachal Pradesh High Court', 'CWP; CWPOA; LPA; FAO; RSA; CRA=Criminal Appeal; Cr.MP(M)=Bail Application; Cr.MMO; COPC=Contempt; CMPMO', {
    causeList: false, unread: { seat: null, why: 'The court’s website does not let Peshi open its lists', page: 'https://hphighcourt.nic.in/' },
  }),
  highCourt('JAMMU_KASHMIR_LADAKH_HC', 'Jammu & Kashmir and Ladakh High Court', 'WP(C); WP(Crl); SWP; OWP; LPA; CRM(M); CM(M); CCP(S)=Contempt; Bail App; Crl R; Mac App; MA; RFA; RSA; CFA; HCP; Arb P; CR; FAO(WC); CPSW; CRMC',
    { seats: ['Jammu', 'Srinagar', 'Ladakh'] }),
  highCourt('JHARKHAND_HC', 'Jharkhand High Court', 'W.P.(C); W.P.(S)=Writ Petition (Service); W.P.(Cr.); W.P.(L)=Writ Petition (Labour); W.P.(T)=Writ Petition (Tax); L.P.A.; B.A.; A.B.A.=Anticipatory Bail Application; Cr.M.P.=Criminal Misc. Petition; Cr.A.(DB); Cr.A.(SJ); Cr.Rev.=Criminal Revision; Cont.(Cvl)=Contempt (Civil); C.M.P.; M.A.=Misc. Appeal; F.A.; S.A.; Tr.Pet.CVL; C.R.'),
  highCourt('KARNATAKA_HC', 'Karnataka High Court', 'WP; WA; CRL.P; CRL.A; CRL.RP=Criminal Revision Petition; RFA; RSA; MFA=Misc. First Appeal; CRP; CCC=Civil Contempt; RP=Review Petition; CMP; WPHC=Writ Petition (Habeas Corpus); COMAP=Commercial Appeal'),
  highCourt('KERALA_HC', 'Kerala High Court', 'WP(C); WP(Crl.); WA; Crl.MC; CRL.A; Bail Appl.=Bail Application; OP(C)=Original Petition (Civil); OP(Crl.)=Original Petition (Criminal); OP(FC)=Original Petition (Family Court); OP(KAT); RFA; RSA; MACA=Motor Accident Claims Appeal; Mat.Appeal=Matrimonial Appeal; CRP; RP=Review Petition; RPFC; RCRev.=Rent Control Revision; Tr.P(C)=Transfer Petition (Civil)'),
  highCourt('MADHYA_PRADESH_HC', 'Madhya Pradesh High Court', 'WP; WA; MCRC=Bail and criminal misc.; CRA=Criminal Appeal; CRR=Criminal Revision; CONC=Contempt (Civil); MP=Misc. Petition; RP=Review Petition; MA=Misc. Appeal; FA; SA; CR=Civil Revision; MCC; AR'),
  highCourt('MADRAS_HC', 'Madras High Court', 'WP; WP(MD)=Writ Petition (Madurai); WA; WA(MD)=Writ Appeal (Madurai); CRL OP; CRL OP(MD)=Criminal Original Petition (Madurai); CRL A; CRL RC; HCP; CRP; CRP(MD)=Civil Revision Petition (Madurai); CMA; SA; AS=Appeal Suit; CS=Civil Suit; OP=Original Petition; CONT P=Contempt Petition; TR CMP; STA'),
  highCourt('MANIPUR_HC', 'Manipur High Court', 'WP(C); WP(CRL); WA; PIL; CONT.CAS(C); CRIL.PETN.=Criminal Petition; CRL.A.; AB; BA; CRP(C.R.P. Art.227)=Civil Revision (Article 227); REVIEW PET.; MC(WP(C)); MC(WA)'),
  highCourt('MEGHALAYA_HC', 'Meghalaya High Court', 'WP(C); WA; PIL; Crl.A.; Crl.Petn.=Criminal Petition; AB; BA; CRP; MC(WPC); Crl.M.C.; Arb.P'),
  highCourt('ORISSA_HC', 'Orissa High Court', 'WP(C); WA; WPCRL; BLAPL=Bail Application; ABLAPL=Anticipatory Bail; CRLMC; CRLA; CRLREV=Criminal Revision; CONTC=Contempt (Civil); CRLMP; MACA=Motor Accident Claims Appeal; RSA; RFA; ARBP'),
  highCourt('PATNA_HC', 'Patna High Court', 'CWJC=Civil Writ Jurisdiction Case; CR. WJC=Criminal Writ Jurisdiction Case; CR. MISC.=Criminal Misc. (bail); LPA; CR. APP (DB)=Criminal Appeal (Division Bench); CR. APP (SJ)=Criminal Appeal (Single Judge); CR. REV.=Criminal Revision; MJC=Misc. Jurisdiction Case; MA=Misc. Appeal; FA; SA; C.R.=Civil Revision'),
  highCourt('PUNJAB_HARYANA_HC', 'Punjab & Haryana High Court', 'CWP; CWP-PIL; CRM-M=Criminal Misc. (Main); CRWP; CRA-S=Criminal Appeal (Single Bench); CRA-D=Criminal Appeal (Division Bench); CRR=Criminal Revision; LPA; FAO; RSA; CR=Civil Revision; COCP=Contempt; CUSAP=Customs Appeal'),
  highCourt('RAJASTHAN_HC', 'Rajasthan High Court', 'C.W.=Civil Writ; S.A.W.=Special Appeal (Writ); CRL.M.(BAIL)=Criminal Misc. (Bail); CRL.M.(PET)=Criminal Misc. (Petition); CRL.W.=Criminal Writ; CRL.A.(S)=Criminal Appeal (Single Bench); CRL.A.(D)=Criminal Appeal (Division Bench); CRL.R.=Criminal Revision; SOSA=Suspension of Sentence; C.M.A.; C.Ist.Appl=Civil First Appeal; C.IInd.APPL=Civil Second Appeal; C.R.=Civil Revision; STR=Sales Tax Revision; ARBAP=Arbitration Application', {
    seats: ['Jaipur', 'Jodhpur'],
    unread: { seat: 'Jodhpur', why: 'Captcha needed: the court shows Jodhpur’s lists only to someone who types one, so Peshi cannot read them by itself', page: 'https://hcraj.nic.in/cishcraj-jp/causelists/' },
  }),
  highCourt('SIKKIM_HC', 'Sikkim High Court', 'WP(C); WP(Crl.); WA; Crl. A.; Crl.M.C.; Bail Appln.; RFA; RSA; MAC App.; Arb.P; Com. A.=Commercial Appeal'),
  highCourt('TELANGANA_HC', 'Telangana High Court', 'WP; WA; CRLP; CC=Contempt Case; CRLA; CRP; MACMA; AS=Appeal Suit; SA; CRLRC; CMA; WP(PIL); COMCA=Commercial Court Appeal; TRCMP'),
  highCourt('TRIPURA_HC', 'Tripura High Court', 'WP(C); WA; WP(C)(PIL)=Writ Petition (Civil) (PIL); Crl.A.; Crl.Petn.=Criminal Petition; BA; AB; MAC App.; RFA; RSA; CRP; Tr.P.(C).=Transfer Petition (Civil)'),
  highCourt('UTTARAKHAND_HC', 'Uttarakhand High Court', 'WPMS=Writ Petition (Single Bench); WPMB=Writ Petition (Division Bench); WPSS=Writ Petition (Service, Single Bench); WPSB=Writ Petition (Service, Division Bench); WPPIL; WPCRL; SPA=Special Appeal; BA1=First Bail Application; CRLA; CRLR=Criminal Revision; C528=Criminal Misc. Application; AO=Appeal from Order; FA; SA; HABC=Habeas Corpus'),
];

const letters = (text: string): string => text.toUpperCase().replace(/[^A-Z]/g, '');

/** "Writ Petition No. 445/2026" as this court prints it, "WP 445/2026". Other text comes back unchanged. */
export function asPrinted(court: Court, caseNumber: string): string {
  const m = /^(\D*?)[\s.-]*(?:\bNos?\b\.?)?\s*(\d[\s\S]*)$/i.exec(caseNumber);
  const type = letters(m?.[1] ?? '');
  if (!type || court.types.some(([printed]) => letters(printed) === type)) return caseNumber;
  const same = court.types.find(([, meaning]) => letters(meaning) === type);
  return same ? `${same[0]} ${m![2]}` : caseNumber;
}

/** Seats of one court use the same case numbers for different cases, so a key says which seat's it is. */
export const seatKey = (seat: string, key: string): string => (seat ? `${seat.toUpperCase()}:${key}` : key);

const plain = (text: string): string => text.toUpperCase().replace(/&|\bAND\b/g, ' ').replace(/[^A-Z]+/g, ' ').trim();

/** The High Court a page names, as "Delhi High Court" or "High Court of Delhi", if it names just one. */
export function courtNamedIn(text: string): Court | undefined {
  const words = ` ${plain(text)} `;
  const named = COURTS.filter((c) => {
    const place = plain(c.name.replace(/ High Court$/, ''));
    return c.orders && (words.includes(` ${place} HIGH COURT `) || words.includes(` HIGH COURT OF ${place} `) || words.includes(` HIGH COURT FOR ${place} `));
  });
  return named.length === 1 ? named[0] : undefined;
}

export const courtById = (id: string): Court | undefined => COURTS.find((c) => c.id === id);
export const courtName = (id: string): string => courtById(id)?.name ?? id;
