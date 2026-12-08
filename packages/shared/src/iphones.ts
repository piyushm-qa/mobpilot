/**
 * iPhone models MobPilot knows, from the iPhone 7 to the iPhone 18 Pro Max: the marketing name for the
 * device list, and the facts about the front of the phone that Studio needs to draw it.
 *
 * Product types come from Apple's model identifiers (Settings → General → About shows the model number;
 * `ios list --details` shows `ProductType`). A model can have several, one per region (the iPhone 18 Pro Max
 * is iPhone19,3 in the US and iPhone19,7 elsewhere). Sizes are in points, the unit iOS lays out in;
 * bezels are measured from the published body and display sizes, so they are close, not exact.
 */

export type IphoneCutout = 'island' | 'notch' | 'home';

export interface IphoneFront {
  /** Screen width in points, held upright. */
  widthPt: number;
  /** Radius of the screen's corners in points; 0 for the square screens of Home-button models. */
  cornerPt: number;
  /** Border each side (metal edge and black bezel together), as a share of the screen width. */
  bezel: number;
  /** Home-button models: the forehead and the chin, each as a share of the screen width. */
  chin?: number;
  cutout: IphoneCutout;
  /** The island or notch, in points. */
  cutoutPt?: { w: number; h: number; top: number };
  /** The Camera Control button on the right side (iPhone 16 and later, not the "e" models). */
  cameraControl?: boolean;
}

export interface IphoneModel { name: string; types: string[]; front: IphoneFront }

const ISLAND = { w: 126, h: 37.33, top: 11 };
// The iPhone 18 Pro moved the infrared camera under the screen: its island is about a third narrower.
const SMALL_ISLAND = { w: 82, h: 37.33, top: 11 };

const home47: IphoneFront = { widthPt: 375, cornerPt: 0, bezel: 0.076, chin: 0.295, cutout: 'home' };
const home55: IphoneFront = { widthPt: 414, cornerPt: 0, bezel: 0.071, chin: 0.27, cutout: 'home' };
const notch = (widthPt: number, cornerPt: number, bezel: number, w: number, h: number): IphoneFront =>
  ({ widthPt, cornerPt, bezel, cutout: 'notch', cutoutPt: { w, h, top: 0 } });
const island = (widthPt: number, cornerPt: number, bezel: number, extra: Partial<IphoneFront> = {}): IphoneFront =>
  ({ widthPt, cornerPt, bezel, cutout: 'island', cutoutPt: ISLAND, ...extra });

export const IPHONES: IphoneModel[] = [
  { name: 'iPhone 7', types: ['iPhone9,1', 'iPhone9,3'], front: home47 },
  { name: 'iPhone 7 Plus', types: ['iPhone9,2', 'iPhone9,4'], front: home55 },
  { name: 'iPhone 8', types: ['iPhone10,1', 'iPhone10,4'], front: home47 },
  { name: 'iPhone 8 Plus', types: ['iPhone10,2', 'iPhone10,5'], front: home55 },
  { name: 'iPhone X', types: ['iPhone10,3', 'iPhone10,6'], front: notch(375, 39, 0.068, 209, 30) },
  { name: 'iPhone XS', types: ['iPhone11,2'], front: notch(375, 39, 0.068, 209, 30) },
  { name: 'iPhone XS Max', types: ['iPhone11,4', 'iPhone11,6'], front: notch(414, 39, 0.065, 209, 30) },
  { name: 'iPhone XR', types: ['iPhone11,8'], front: notch(414, 41.5, 0.087, 224, 32) },
  { name: 'iPhone 11', types: ['iPhone12,1'], front: notch(414, 41.5, 0.087, 224, 32) },
  { name: 'iPhone 11 Pro', types: ['iPhone12,3'], front: notch(375, 39, 0.068, 209, 30) },
  { name: 'iPhone 11 Pro Max', types: ['iPhone12,5'], front: notch(414, 39, 0.065, 209, 30) },
  { name: 'iPhone SE (2nd generation)', types: ['iPhone12,8'], front: home47 },
  { name: 'iPhone 12 mini', types: ['iPhone13,1'], front: notch(375, 44, 0.057, 226, 35) },
  { name: 'iPhone 12', types: ['iPhone13,2'], front: notch(390, 47.33, 0.053, 210, 32) },
  { name: 'iPhone 12 Pro', types: ['iPhone13,3'], front: notch(390, 47.33, 0.053, 210, 32) },
  { name: 'iPhone 12 Pro Max', types: ['iPhone13,4'], front: notch(428, 53.33, 0.048, 210, 32) },
  { name: 'iPhone 13 mini', types: ['iPhone14,4'], front: notch(375, 44, 0.057, 174, 35) },
  { name: 'iPhone 13', types: ['iPhone14,5'], front: notch(390, 47.33, 0.053, 162, 33) },
  { name: 'iPhone 13 Pro', types: ['iPhone14,2'], front: notch(390, 47.33, 0.053, 162, 33) },
  { name: 'iPhone 13 Pro Max', types: ['iPhone14,3'], front: notch(428, 53.33, 0.048, 162, 33) },
  { name: 'iPhone SE (3rd generation)', types: ['iPhone14,6'], front: home47 },
  { name: 'iPhone 14', types: ['iPhone14,7'], front: notch(390, 47.33, 0.053, 162, 33) },
  { name: 'iPhone 14 Plus', types: ['iPhone14,8'], front: notch(428, 53.33, 0.048, 162, 33) },
  { name: 'iPhone 14 Pro', types: ['iPhone15,2'], front: island(393, 55, 0.049) },
  { name: 'iPhone 14 Pro Max', types: ['iPhone15,3'], front: island(430, 55, 0.045) },
  { name: 'iPhone 15', types: ['iPhone15,4'], front: island(393, 55, 0.05) },
  { name: 'iPhone 15 Plus', types: ['iPhone15,5'], front: island(430, 55, 0.046) },
  { name: 'iPhone 15 Pro', types: ['iPhone16,1'], front: island(393, 55, 0.042) },
  { name: 'iPhone 15 Pro Max', types: ['iPhone16,2'], front: island(430, 55, 0.039) },
  { name: 'iPhone 16', types: ['iPhone17,3'], front: island(393, 55, 0.05, { cameraControl: true }) },
  { name: 'iPhone 16 Plus', types: ['iPhone17,4'], front: island(430, 55, 0.046, { cameraControl: true }) },
  { name: 'iPhone 16 Pro', types: ['iPhone17,1'], front: island(402, 62, 0.037, { cameraControl: true }) },
  { name: 'iPhone 16 Pro Max', types: ['iPhone17,2'], front: island(440, 62, 0.032, { cameraControl: true }) },
  { name: 'iPhone 16e', types: ['iPhone17,5'], front: notch(390, 47.33, 0.053, 162, 33) },
  { name: 'iPhone 17', types: ['iPhone18,3'], front: island(402, 62, 0.037, { cameraControl: true }) },
  { name: 'iPhone 17 Pro', types: ['iPhone18,1'], front: island(402, 62, 0.04, { cameraControl: true }) },
  { name: 'iPhone 17 Pro Max', types: ['iPhone18,2'], front: island(440, 62, 0.035, { cameraControl: true }) },
  { name: 'iPhone Air', types: ['iPhone18,4'], front: island(420, 62, 0.037, { cameraControl: true }) },
  { name: 'iPhone 17e', types: ['iPhone18,5'], front: notch(390, 47.33, 0.053, 162, 33) },
  { name: 'iPhone 18 Pro', types: ['iPhone19,2'], front: island(402, 62, 0.037, { cameraControl: true, cutoutPt: SMALL_ISLAND }) },
  { name: 'iPhone 18 Pro Max', types: ['iPhone19,3', 'iPhone19,7'], front: island(440, 62, 0.035, { cameraControl: true, cutoutPt: SMALL_ISLAND }) },
];

const byType = new Map(IPHONES.flatMap((m) => m.types.map((t) => [t, m] as const)));
const byName = new Map(IPHONES.map((m) => [m.name.toLowerCase(), m] as const));

/** The iPhone with this product type ("iPhone12,1"), if MobPilot knows it. */
export function iphoneByType(productType: string): IphoneModel | undefined {
  return byType.get(productType);
}

/**
 * The iPhone a device-list name stands for: a marketing name ("iPhone 11"), or the product type MobPilot
 * shows for a model it has no name for ("iPhone (iPhone19,3)").
 */
export function iphoneByName(name: string): IphoneModel | undefined {
  const type = /\biPhone\d+,\d+\b/.exec(name)?.[0];
  return (type && byType.get(type)) || byName.get(name.trim().toLowerCase());
}
