import { formatTime } from "@/lib/emails";

export const time = (iso: string) => formatTime(new Date(iso));
