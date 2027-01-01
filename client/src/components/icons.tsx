// Icons: Lucide, 1.75px stroke, 16px by default (docs/DESIGN.md → Iconography).
// The names are the app's own, so pages don't depend on Lucide's names.
import { Box, Check, CircleAlert, Clock, Copy, Download, ExternalLink, FilePenLine, History, Info, ListChecks, Lock, Mail, MessageCircle, MessageCircleOff, Moon, Palette, Plus, RotateCw, Scale, Sun, Tag, TriangleAlert, Upload, X, type LucideIcon, type LucideProps } from 'lucide-react';

type P = Omit<LucideProps, 'ref'>;

const icon = (Glyph: LucideIcon) =>
  function Icon(p: P) {
    return <Glyph size={16} strokeWidth={1.75} absoluteStrokeWidth aria-hidden="true" focusable="false" {...p} />;
  };

export const IconUpload = icon(Upload);
export const IconCube = icon(Box);
export const IconPlus = icon(Plus);
export const IconX = icon(X);
export const IconAlert = icon(TriangleAlert);
export const IconError = icon(CircleAlert);
export const IconInfo = icon(Info);
export const IconCheck = icon(Check);
export const IconDownload = icon(Download);
export const IconLink = icon(ExternalLink);
export const IconClock = icon(Clock);
export const IconSun = icon(Sun);
export const IconMoon = icon(Moon);
export const IconScale = icon(Scale);
export const IconHistory = icon(History);
export const IconPalette = icon(Palette);
export const IconPrice = icon(Tag);
export const IconChat = icon(MessageCircleOff);
export const IconList = icon(ListChecks);
export const IconDraft = icon(FilePenLine);
export const IconLock = icon(Lock);
export const IconMessage = icon(MessageCircle);
export const IconMail = icon(Mail);
export const IconCopy = icon(Copy);
export const IconAgain = icon(RotateCw);
