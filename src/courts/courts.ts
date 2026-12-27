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
}

const highCourt = (id: string, name: string, causeList = false): Court => ({ id, name, causeList, orders: true });

export const COURTS: readonly Court[] = [
  { id: 'SUPREME_COURT', name: 'Supreme Court of India', causeList: true, orders: false },
  highCourt('DELHI_HC', 'Delhi High Court', true),
  highCourt('ALLAHABAD_HC', 'Allahabad High Court'),
  highCourt('ANDHRA_PRADESH_HC', 'Andhra Pradesh High Court'),
  highCourt('BOMBAY_HC', 'Bombay High Court'),
  highCourt('CALCUTTA_HC', 'Calcutta High Court'),
  highCourt('CHHATTISGARH_HC', 'Chhattisgarh High Court'),
  highCourt('GAUHATI_HC', 'Gauhati High Court'),
  highCourt('GUJARAT_HC', 'Gujarat High Court'),
  highCourt('HIMACHAL_PRADESH_HC', 'Himachal Pradesh High Court'),
  highCourt('JAMMU_KASHMIR_LADAKH_HC', 'Jammu & Kashmir and Ladakh High Court'),
  highCourt('JHARKHAND_HC', 'Jharkhand High Court'),
  highCourt('KARNATAKA_HC', 'Karnataka High Court'),
  highCourt('KERALA_HC', 'Kerala High Court'),
  highCourt('MADHYA_PRADESH_HC', 'Madhya Pradesh High Court'),
  highCourt('MADRAS_HC', 'Madras High Court'),
  highCourt('MANIPUR_HC', 'Manipur High Court'),
  highCourt('MEGHALAYA_HC', 'Meghalaya High Court'),
  highCourt('ORISSA_HC', 'Orissa High Court'),
  highCourt('PATNA_HC', 'Patna High Court'),
  highCourt('PUNJAB_HARYANA_HC', 'Punjab & Haryana High Court'),
  highCourt('RAJASTHAN_HC', 'Rajasthan High Court'),
  highCourt('SIKKIM_HC', 'Sikkim High Court'),
  highCourt('TELANGANA_HC', 'Telangana High Court'),
  highCourt('TRIPURA_HC', 'Tripura High Court'),
  highCourt('UTTARAKHAND_HC', 'Uttarakhand High Court'),
];

export const courtById = (id: string): Court | undefined => COURTS.find((c) => c.id === id);
export const courtName = (id: string): string => courtById(id)?.name ?? id;
