import { ArrowRight, History, Home, Settings, Users, WalletCards } from "lucide-react";

export const primaryNavigation = [
  ["budget", "Enveloppes", WalletCards],
  ["dashboard", "Vue d’ensemble", Home],
] as const;

export const moreNavigation = [
  ["payments", "Versements", Users],
  ["pot", "Pot commun", ArrowRight],
  ["history", "Historique", History],
  ["settings", "Paramètres", Settings],
] as const;

export const navigation = [...primaryNavigation, ...moreNavigation] as const;
export type View = typeof navigation[number][0];
