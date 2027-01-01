// Types shared by the server API and the React client.
import type { Lang } from './i18n.ts';

/** admin: the site owner, who sets up the site itself. It says nothing about printers (Kind does). */
export type Role = 'admin' | 'user';

/** What someone is here for: a Maker has printers and takes requests, a User only sends them. Makers can send requests too. */
export type Kind = 'maker' | 'user';

export interface User {
  id: number;
  name: string;
  email: string;
  role: Role;
  /** null until the person has said which one they are: someone who signed up with Google is asked on their first visit. */
  kind: Kind | null;
  /** Receives emails about their prints (and, for Makers, new requests). */
  emailNotify: boolean;
  /** App and email language; '' until the person's first visit sets it. */
  language: Lang | '';
  /** Can sign in with Google. */
  google: boolean;
  /** Can sign in with a password. Accounts made with Google start without one. */
  hasPassword: boolean;
  /** Sent a request without an account: no password and no Google, so only the links in their emails let them in. */
  guest: boolean;
  createdAt: string;
}

export interface UserSummary extends User {
  /** Requests they have sent, to any Maker. */
  jobs: number;
  /** Requests still open that they sent or, as a Maker, received. They end when the account is deleted. */
  open: number;
}

/** What anyone signed in can see of a Maker with a printer. */
export interface MakerInfo {
  id: number;
  name: string;
  /** Short message shown with their printers ("Away until Sunday"). */
  note: string;
}

/** What the people who sent a Maker a request can see too. */
export interface MakerContact extends MakerInfo {
  /** How to reach them, in their own words. Where they are is theirs to say here, never shown with their printers. */
  contact: string;
  /** How to pay (bank details, cash, etc). */
  paymentInfo: string;
}

/** Each Maker's own settings. */
export interface MakerSettings {
  /** Shown to everyone with their printers. Empty: the first name on their account. */
  makerName: string;
  contact: string;
  announcement: string;
  paymentInfo: string;
  startupMinutes: number;
  changeoverMinutes: number;
  electricityPrice: number;
  baseFee: number;
  markupPct: number;
  minCharge: number;
  roundTo: number;
  wastePct: number;
  /** Email them about requests, messages, printer problems and low filament. */
  notifyOwner: boolean;
  /** Their own page, for anyone with the link: what they print with, and what a MakerWorld model costs. */
  pageOn: boolean;
  /** The last part of the page's address: triditr.com/m/<pageAddress>. Empty until it's first switched on. */
  pageAddress: string;
  /** People can send a request from the page without an account. Needs email, to confirm their address. */
  pageGuests: boolean;
}

// ---------- a Maker's own page ----------
// Anyone with the link sees it without signing in, so it has only what's needed to pick and to get a price.

export interface PagePrinter extends Pick<Printer, 'id' | 'name' | 'model' | 'status' | 'buildX' | 'buildY' | 'buildZ' | 'nozzle' | 'maxColors'> {
  availability: Pick<PrinterAvailability, 'available' | 'freeNow' | 'nextFreeAt'>;
}

export interface PageSpool extends Pick<Filament, 'id' | 'material' | 'brand' | 'colorName' | 'colorHex'> {
  /** In a printer's AMS right now. */
  loaded: boolean;
  inStock: boolean;
}

export interface MakerPage {
  address: string;
  maker: MakerInfo;
  printers: PagePrinter[];
  spools: PageSpool[];
  /** A request can be sent from here without an account. */
  guests: boolean;
}

/** What a visitor picked on a Maker's page. Without `filaments`, the closest spools are picked for them. */
export interface PageQuoteRequest {
  link: string;
  profileId: number;
  plates: number[];
  printerId: number;
  quantity: number;
  filaments?: QuoteRequest['filaments'];
}

export interface PageQuote {
  slots: ModelSlot[];
  /** The spools this price is for. */
  filaments: QuoteRequest['filaments'];
  quote: Quote;
}

// ---------- requests without an account ----------

/** What the person sees when they confirm a request they sent from a Maker's page. */
export interface GuestRequest {
  /** What was entered as their name and note. Shown, because anyone can enter anyone's email address. */
  name: string;
  notes: string;
  title: string;
  imageUrl: string | null;
  /** The Maker's name. */
  maker: string;
  printer: string;
  colours: Pick<JobFilament, 'material' | 'colorName' | 'colorHex'>[];
  quantity: number;
  total: number;
}

/** What a link from a guest's email is for. */
export interface GuestLinkInfo {
  /** confirm: a request waits to be sent. open: lets them in. account: this email has an account, so they sign in. */
  state: 'confirm' | 'open' | 'account';
  email: string;
  /** They're signed in as this person right now. */
  mine: boolean;
  /** Only until it's sent. */
  request: GuestRequest | null;
  /** The same picks for New print, as a query string. */
  picks: string | null;
}

export interface GuestSent {
  jobId: number | null;
  /** It couldn't be sent as agreed, for the reason in `problem`: a draft to check and send. */
  draftId: string | null;
  problem: string;
}

/** What deleting the signed-in person's account would do. */
export interface AccountClosing {
  /** Why it can't be done right now, or ''. */
  blocked: string;
  /** Requests of theirs that are waiting, and get cancelled. */
  cancels: number;
  /** Requests waiting in their queue, which get declined. */
  declines: number;
  /** Whether Makers keep prints they made for them, without the name. */
  kept: boolean;
  /** What Makers haven't marked as paid yet. */
  owed: { maker: string; amount: number }[];
}

/** The site's own settings, for the site owner only. */
export interface Settings {
  shopName: string;
  /** Address people use to reach the app, for links in emails (e.g. http://192.168.1.20:3000). */
  publicUrl: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
  smtpFrom: string;
  /** Start/finish app prints automatically from live printer status. */
  autoTrack: boolean;
  /** Slice uploads with Bambu Studio for exact numbers. */
  slicerEnabled: boolean;
  /** Path to the slicer executable; empty = auto-detect. */
  slicerPath: string;
  /** From Google's console. Signing in with Google is on when both are set. */
  googleClientId: string;
  googleClientSecret: string;
}

export interface SlicerStatus {
  available: boolean;
  path: string | null;
  version: string | null;
  error: string | null;
}

/** Another computer that slices for this server (null when none is set up). */
export interface SlicerWorkerStatus {
  online: boolean;
  /** The computer's name; null until it has connected. */
  name: string | null;
  version: string | null;
  error: string | null;
  lastSeenAt: string | null;
}

/** What the site owner gets from GET /api/settings: secrets masked, plus status info. */
export interface OwnerSettings extends Settings {
  smtpPassSet: boolean;
  googleClientSecretSet: boolean;
  emailError: string | null;
  slicer: SlicerStatus;
}

export type LiveState = 'idle' | 'preparing' | 'printing' | 'paused' | 'finished' | 'failed' | 'unknown';

export interface AmsTray {
  /** Bambu tray index: AMS unit * 4 + slot, 254 = external spool. */
  id: number;
  label: string;
  type: string | null;
  color: string | null;
  /** Percent left (Bambu RFID spools only). */
  remain: number | null;
  name: string | null;
  active: boolean;
  /** The spool's RFID tag id (Bambu spools only): identifies the spool itself. */
  uuid: string | null;
  /** Filament weight of a full spool from the tag, e.g. 1000 (Bambu spools only). */
  spoolWeight: number | null;
  /** Bambu's filament preset id, e.g. "GFA19", and colour code, e.g. "B00" (from the tag). */
  profileId: string | null;
  colorCode: string | null;
  /** Bambu's name for the colour, e.g. "Jade White" (Bambu spools, when Bambu Studio is installed). */
  bambuName: string | null;
  /** Inventory spool this tray was matched to by colour and material. */
  filamentId: number | null;
  /** That spool's colour name, e.g. "Latte Brown". */
  spoolName: string | null;
}

/** A spool loaded in a connected printer's AMS, as offered for import into the inventory. */
export interface AmsCandidate {
  /** Stable id for this spool: "rfid:<tag id>" for Bambu spools, otherwise printer, slot, material and colour. */
  key: string;
  printerId: number;
  printerName: string;
  trayId: number;
  /** "Slot 2", "External spool" (English, translated by the app). */
  label: string;
  type: string;
  colorHex: string;
  /** Has a Bambu RFID tag. */
  tagged: boolean;
  /** Percent left according to the tag. */
  remainPct: number | null;
  /**
   * known: in the inventory (same RFID tag). similar: looks like an inventory spool (same material and
   * colour), which for a spool without a tag is assumed to be it. new: not in the inventory.
   */
  status: 'known' | 'similar' | 'new';
  match: { filamentId: number; colorName: string; material: string; brand: string } | null;
  /** The owner chose not to add it before. */
  skipped: boolean;
  /** Prefill for the inventory; colorName is '' when there's no name to suggest. */
  suggest: {
    material: string;
    brand: string;
    colorName: string;
    colorHex: string;
    spoolWeight: number;
    remaining: number;
    /** From the latest spool of the same material, if any. */
    costPerKg: number | null;
    density: number;
  };
}

export interface PrinterLive {
  connected: boolean;
  error: string | null;
  updatedAt: string | null;
  state: LiveState;
  /** 0..1 */
  progress: number | null;
  remainingMin: number | null;
  layer: number | null;
  totalLayers: number | null;
  /** For the printer's Maker only: it usually contains the print's title. */
  jobName: string | null;
  nozzleTemp: number | null;
  bedTemp: number | null;
  trays: AmsTray[];
}

export type PrinterStatus = 'idle' | 'printing' | 'paused' | 'maintenance' | 'offline';

export interface Printer {
  id: number;
  makerId: number;
  name: string;
  model: string;
  status: PrinterStatus;
  buildX: number;
  buildY: number;
  buildZ: number;
  nozzle: number;
  /** How many filaments can be loaded at once (AMS = 4, single spool = 1). */
  maxColors: number;
  /** Average effective throughput in mm³/s, used for geometry-based time estimates. */
  flowRate: number;
  powerWatts: number;
  hourlyRate: number;
  /** The Maker's own (non-app) print or manual block. */
  busyUntil: string | null;
  notes: string;
  active: boolean;
  /** Build plate used for slicing, e.g. "Textured PEI Plate". */
  bedType: string;
  /** Bambu LAN connection details (for the printer's Maker only; null for others or when not set up). */
  connection: { host: string; serial: string; hasAccessCode: boolean } | null;
}

export interface ScheduleEntry {
  /** Which print this is and whose. All null when it's someone else's and the viewer isn't the printer's Maker. */
  jobId: number | null;
  title: string | null;
  userId: number | null;
  userName: string | null;
  startAt: string;
  endAt: string;
}

export interface PrinterAvailability {
  /** false when the printer is in maintenance or offline. */
  available: boolean;
  freeNow: boolean;
  /** When a newly submitted job could start (end of current print + queue). */
  nextFreeAt: string | null;
  current: (ScheduleEntry & { progress: number }) | null;
  busyUntil: string | null;
  /** A print the printer reports that isn't an app job (e.g. the Maker's own). The title is for the Maker only. */
  external: { title: string | null; progress: number | null; endAt: string } | null;
  queue: ScheduleEntry[];
  /** Live status from the printer, when connected. */
  live: PrinterLive | null;
}

export interface PrinterWithAvailability extends Printer {
  maker: MakerInfo;
  availability: PrinterAvailability;
}

export interface Filament {
  id: number;
  /** Whose spool it is. It can only be printed on that Maker's printers. */
  makerId: number;
  material: string;
  brand: string;
  colorName: string;
  colorHex: string;
  /** Filament on a full roll, e.g. 1000. */
  spoolWeight: number;
  /** Grams left on the roll in use. */
  remaining: number;
  /** Sealed rolls of the same filament on the shelf. */
  spares: number;
  /** remaining + spares × spoolWeight */
  onHand: number;
  /** Grams promised to queued/printing jobs. */
  reserved: number;
  /** onHand - reserved */
  available: number;
  /** What the empty spool itself weighs, for weighing it on a scale; null until known. */
  emptyWeight: number | null;
  costPerKg: number;
  density: number;
  diameter: number;
  notes: string;
  /** Where its Maker buys it (for them only). */
  shopUrl: string;
  active: boolean;
  /** e.g. "A1 · Slot 2" when this spool is loaded in a connected printer's AMS. */
  loadedIn: string | null;
  /** Grams used by prints in the last 30 days. */
  used30d: number;
  /** When a print last used it. */
  lastUsedAt: string | null;
}

/**
 * One change to a spool's grams:
 * - added: put in the inventory
 * - print: a request that finished (or failed) took its filament
 * - own: the owner's own print, counted from the printer or logged by hand
 * - weighed: set from a kitchen scale
 * - corrected: set by hand in the spool's details
 * - new_roll: an empty roll replaced by a full one
 */
export type SpoolLogKind = 'added' | 'print' | 'own' | 'weighed' | 'corrected' | 'new_roll';

export interface SpoolLogEntry {
  id: number;
  at: string;
  kind: SpoolLogKind;
  /** Grams added (+) or used (−). */
  delta: number;
  /** Grams left afterwards; null for entries rebuilt from prints made before the history existed. */
  remaining: number | null;
  jobId: number | null;
  jobTitle: string | null;
  runId: number | null;
  note: string;
}

/** A spool that fed one of the owner's own prints, as seen in the AMS. */
export interface RunSpool {
  /** The inventory spool it was matched to, if any. */
  filamentId: number | null;
  /** "Slot 2", "External spool" (English, translated by the app). */
  label: string;
  type: string | null;
  color: string | null;
  /** Grams counted for it, once the owner has counted the print. */
  grams?: number;
}

/**
 * A print the printer ran without a request: the owner's own, from Bambu Studio, Handy or MakerWorld.
 * Tracked from live status so its filament can be taken off the spools.
 */
export interface PrinterRun {
  id: number;
  printerId: number | null;
  printerName: string | null;
  name: string;
  /** null when the app first saw it mid-print. */
  startedAt: string | null;
  endedAt: string | null;
  /** finished, or stopped (failed or cancelled) at `progress`. null while it's still printing. */
  outcome: 'finished' | 'stopped' | null;
  progress: number | null;
  /** running: still printing. to_count: ended, waiting for the owner. counted / skipped: done. */
  status: 'running' | 'to_count' | 'counted' | 'skipped';
  spools: RunSpool[];
  /** Grams per spool the last time a print with the same name was counted, in the same order. */
  lastTime: number[] | null;
}

export interface PrintSettings {
  layerHeight: number;
  infill: number;
  walls: number;
  supports: boolean;
}

/** 'makerworld': a print profile picked from a MakerWorld link; there's no file. */
export type ModelFormat = 'stl' | 'obj' | '3mf' | 'gcode' | 'gcode.3mf' | 'makerworld';

/** One object in the file, in the order its triangles appear in the preview. */
export interface ModelPart {
  triangles: number;
  /** Bounding box in the file's coordinates, mm. */
  min: [number, number, number];
  max: [number, number, number];
  /** mm³ */
  volume: number;
  /** mm² */
  area: number;
  /** Index into MeshStats.plates, when the file says which plate it's on. */
  plate?: number;
}

export interface MeshStats {
  triangles: number;
  /** mm³ */
  volume: number;
  /** mm² */
  area: number;
  /** Overall bounding box, mm. */
  size: [number, number, number];
  /** Largest single object's bounding box, mm (used for the build-volume check). */
  maxPartSize: [number, number, number];
  parts: number;
  /** Missing for one part, very many parts, and files uploaded before this was recorded. */
  partList?: ModelPart[];
  /** Middle of each plate in a Bambu Studio / Orca project, in the file's coordinates. */
  plates?: { x: number; y: number }[];
}

export interface SlicedFilament {
  slot: number;
  type?: string;
  color?: string;
  grams: number;
  meters?: number;
}

export interface SlicedInfo {
  timeS: number;
  plates: number;
  printerModel?: string;
  layerHeight?: number;
  filaments: SlicedFilament[];
}

export interface ProjectInfo {
  printerModel?: string;
  layerHeight?: number;
  infill?: number;
  walls?: number;
  supports?: boolean;
}

export interface ModelSlot {
  slot: number;
  /** Fraction of the model's material in this slot (geometry estimate). */
  share: number;
  type?: string;
  color?: string;
  /** Exact grams when the file is sliced. */
  grams?: number;
}

export interface ModelAnalysis {
  format: ModelFormat;
  mesh: MeshStats | null;
  sliced: SlicedInfo | null;
  project: ProjectInfo | null;
  slots: ModelSlot[];
  painted: boolean;
  hasPreview: boolean;
  warnings: string[];
  /** Set when the print comes from a MakerWorld link. */
  makerworld?: MakerWorldPick;
}

// ---------- MakerWorld ----------

export interface MakerWorldFilament {
  /** The filament's number in the profile's project (1-based). */
  id: number;
  type: string;
  color: string;
  grams: number;
  meters: number;
}

export interface MakerWorldPlate {
  /** 1-based, as in Bambu Studio. */
  index: number;
  name: string;
  imageUrl: string | null;
  timeS: number;
  grams: number;
  filaments: MakerWorldFilament[];
}

export interface MakerWorldProfile {
  /** MakerWorld's id for the profile (the #profileId-… in its links). */
  id: number;
  title: string;
  imageUrl: string | null;
  /** Bambu printer it was made for, e.g. "A1 mini". */
  printer: string | null;
  nozzle: number | null;
  timeS: number;
  grams: number;
  plates: MakerWorldPlate[];
  settings: { layerHeight: number | null; walls: number | null; infill: number | null };
  isDefault: boolean;
  prints: number;
  /** The same plates as MakerWorld sliced them for other printers. */
  versions: MakerWorldVersion[];
}

export interface MakerWorldVersion {
  printer: string;
  nozzle: number | null;
  timeS: number;
  grams: number;
  /** Same plate numbers as the profile's own. */
  plates: MakerWorldPlate[];
}

export interface MakerWorldModel {
  id: number;
  title: string;
  /** The model page. */
  url: string;
  imageUrl: string | null;
  designer: string;
  /** Has to be bought (or redeemed with points) on MakerWorld before it can be printed. */
  needsPurchase: boolean;
  profiles: MakerWorldProfile[];
  /** The profile named in the pasted link (#profileId-…), if any. */
  linkedProfileId: number | null;
}

/** The profile and plates someone picked from a MakerWorld model. */
export interface MakerWorldPick {
  designId: number;
  designTitle: string;
  profileId: number;
  profileTitle: string;
  printer: string | null;
  /** Plate numbers picked (1-based). */
  plates: number[];
  plateCount: number;
  /** The model page with this profile selected. */
  url: string;
  settings: MakerWorldProfile['settings'];
  needsPurchase: boolean;
  /** Pictures of the picked plates, on MakerWorld. */
  plateImages: string[];
  /** For "Change profile": whether there's anything else to pick. */
  choices: boolean;
  /** The picked plates' numbers for other printers. Missing in prints from before these were read. */
  versions?: { printer: string; nozzle: number | null; sliced: SlicedInfo }[];
}

export interface UploadInfo {
  id: string;
  filename: string;
  size: number;
  analysis: ModelAnalysis;
  hasThumbnail: boolean;
  /** The thumbnail came with the file (never replaced by a captured preview). */
  thumbnailFromFile: boolean;
  createdAt: string;
  /** The uploader's unsent setup for this file; null once sent (or for other viewers). */
  draft: PrintDraft | null;
}

/** A print being set up but not sent yet. Saved automatically while the person edits. */
export interface PrintDraft {
  title?: string;
  notes?: string;
  sourceUrl?: string;
  printerId?: number | null;
  settings?: PrintSettings;
  quantity?: number;
  filaments?: { slot: number; filamentId: number | null }[];
}

export interface DraftSummary {
  uploadId: string;
  filename: string;
  /** Empty when the person hasn't named it yet. */
  title: string;
  hasThumbnail: boolean;
  /** Colours of the spools picked so far. */
  colors: string[];
  updatedAt: string;
  /** Deleted after this unless it's opened or edited again. */
  expiresAt: string;
}

export interface QuoteRequest {
  /** A waiting request that's being changed: what it has reserved is free for it. */
  jobId?: number;
  uploadId: string;
  printerId: number;
  settings: PrintSettings;
  quantity: number;
  filaments: { slot: number; filamentId: number | null }[];
}

export interface QuoteSlot {
  slot: number;
  filamentId: number | null;
  grams: number;
  meters: number;
  cost: number;
}

export interface CostBreakdown {
  material: number;
  electricity: number;
  machine: number;
  markup: number;
  fee: number;
  minimumApplied: boolean;
  total: number;
}

export interface QuoteIssue {
  level: 'error' | 'warning' | 'info';
  message: string;
}

/**
 * Where a quote's numbers come from:
 * - sliced:   the uploaded file was already sliced (exact)
 * - slicer:   sliced on the server with Bambu Studio (exact)
 * - geometry: estimated from the model's shape
 * - makerworld: MakerWorld's own numbers for the picked print profile
 * - owner: what the owner read in Bambu Studio, entered on a sent print
 */
export type EstimateSource = 'sliced' | 'slicer' | 'geometry' | 'makerworld' | 'owner';

export type SliceStatus = 'none' | 'queued' | 'running' | 'done' | 'failed';

export interface Quote {
  source: EstimateSource;
  /** Estimated from the shape, or made for another printer. */
  approximate: boolean;
  /** Server-side slicing progress for this exact configuration. */
  slicing: { status: SliceStatus; message: string | null };
  /** Which sliced file the layer preview can show: 'file' (the upload itself), a slice's key, or none (yet). */
  layers: string | null;
  /** Total for all copies, including warm-up. */
  timeS: number;
  unitTimeS: number;
  /** Plates in one copy. Each is a print of its own on the printer. */
  plates: number;
  grams: number;
  meters: number;
  slots: QuoteSlot[];
  cost: CostBreakdown;
  startAt: string | null;
  endAt: string | null;
  /** How the printer's Maker wants to be paid, or ''. */
  paymentInfo: string;
  issues: QuoteIssue[];
  canSubmit: boolean;
  /** A waiting request being changed, with nothing yet that affects these numbers: they're the ones agreed on. */
  agreed?: boolean;
}

export type JobStatus = 'queued' | 'printing' | 'completed' | 'failed' | 'cancelled' | 'rejected';

export interface JobFilament {
  slot: number;
  filamentId: number | null;
  material: string;
  colorName: string;
  colorHex: string;
  grams: number;
  usedGrams: number | null;
}

export interface Job {
  id: number;
  userId: number;
  userName: string;
  /** Whoever sent it has deleted their account. The Maker keeps the print, without its files. */
  userDeleted: boolean;
  uploadId: string;
  filename: string;
  format: ModelFormat;
  hasThumbnail: boolean;
  /** Who prints it. null when that account was deleted. */
  maker: MakerContact | null;
  printerId: number | null;
  printerName: string | null;
  title: string;
  notes: string;
  sourceUrl: string;
  settings: PrintSettings;
  quantity: number;
  estTimeS: number;
  estGrams: number;
  estimateSource: EstimateSource;
  /** Estimated from the shape, or MakerWorld's numbers for another printer. */
  approximate: boolean;
  /** A ready-to-print file sliced by the server for this job's printer and settings. */
  hasSlicedFile: boolean;
  cost: CostBreakdown;
  price: number;
  status: JobStatus;
  statusNote: string;
  paid: boolean;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  filaments: JobFilament[];
  /** For a print from a MakerWorld link: which profile and plates to print. */
  makerworld: MakerWorldPick | null;
  /** Planned (or, while printing, live) timing; progress is 0..1 while printing. Counts with `change` when there is one. */
  schedule: { startAt: string; endAt: string; progress?: number } | null;
  /** New details from the owner, waiting for the person's answer. The print can't start until then. */
  change: JobChange | null;
  /**
   * For a request with several plates: how many it needs (for all copies), how many are done, and
   * whether the printer still has to start the next one. null when it's a single print.
   */
  plates: { total: number; done: number; waiting: boolean } | null;
  /** When the Maker said they'd print it, or null. A request they start right away counts as accepted. */
  acceptedAt: string | null;
  /** Messages on the request, and how many each side hasn't read. */
  messages: { total: number; newForUser: number; newForMaker: number };
}

/** One message on a request, as one of its two sides sees it. */
export interface JobMessage {
  id: number;
  mine: boolean;
  text: string;
  at: string;
}

export interface JobThread {
  jobId: number;
  title: string;
  /** Who the reader is writing with. */
  other: string;
  messages: JobMessage[];
}

/** A request with messages the signed-in person hasn't read. */
export interface UnreadThread {
  jobId: number;
  title: string;
  /** Who wrote. */
  from: string;
  count: number;
  /** They're the request's Maker, rather than the person who sent it. */
  asMaker: boolean;
}

/** A print Tridi saw on a printer that may be one of the requests, for the owner to say which. */
export interface UnknownPrint {
  runId: number;
  printerName: string;
  /** What the printer calls it. */
  name: string;
  /** false once the printer has finished it. */
  printing: boolean;
  /** The requests it can be, likeliest first. */
  jobs: { id: number; title: string; userName: string; /** The next plate of a request that has started. */ nextPlate: boolean }[];
}

/** Time, filament (for all copies) and price the owner wants to change on a queued request. */
export interface JobChange {
  timeS: number;
  grams: number;
  filaments: { slot: number; grams: number }[];
  price: number;
  /** The owner's message, or ''. */
  note: string;
  /** Also tells one set of details from the next. */
  sentAt: string;
  /** false when the person got no email about it: theirs are off, or sending it failed. */
  emailed: boolean;
}

export interface MeResponse {
  user: User | null;
  needsSetup: boolean;
  /** People can sign in with Google. */
  google: boolean;
  /** Came back from Google with this email, which already has an account: its password connects the two. */
  googleEmail: string | null;
  /** "Forgot password?" can email a link. */
  passwordReset: boolean;
  shopName: string;
}
