// Adapted from Orca (https://github.com/stablyai/orca),
// src/renderer/src/components/native-chat/viewport/scroll/native-chat-autoscroll.ts.
// Copyright (c) 2026 Lovecast Inc. MIT License, full text in third_party/orca/LICENSE.

export type ScrollGeometry = { scrollTop: number; scrollHeight: number; clientHeight: number };

export function geometryOf(element: HTMLElement): ScrollGeometry {
  return { scrollTop: element.scrollTop, scrollHeight: element.scrollHeight, clientHeight: element.clientHeight };
}

/** Hide the jump affordance while the latest output is still nearby. */
export const JUMP_THRESHOLD_PX = 48;

/** Allow bottom rounding noise without following a reader who moved up a line. */
export const FOLLOW_REARM_PX = 4;

export function distanceFromBottom(geometry: ScrollGeometry) {
  return Math.max(0, geometry.scrollHeight - geometry.clientHeight - geometry.scrollTop);
}

export function isNearBottom(geometry: ScrollGeometry, threshold = JUMP_THRESHOLD_PX) {
  return distanceFromBottom(geometry) <= threshold;
}

/** Offer a jump only to detached readers with content still below the viewport. */
export function shouldShowJumpToLatest(following: boolean, geometry: ScrollGeometry) {
  return !following && distanceFromBottom(geometry) > JUMP_THRESHOLD_PX;
}

export type FollowIntent = {
  following: boolean;
  geometry: ScrollGeometry;
  /** Offset and distance from the end at the previous scroll event. */
  previousScrollTop: number;
  previousDistanceFromEnd: number;
};

/** The app only ever writes the end offset, so an upward move away from the tail is the reader's. */
export function nextFollowingEnd(intent: FollowIntent) {
  if (intent.following)
    return intent.geometry.scrollTop >= intent.previousScrollTop || isNearBottom(intent.geometry, FOLLOW_REARM_PX);
  if (distanceFromBottom(intent.geometry) > intent.previousDistanceFromEnd) return false;
  return isNearBottom(intent.geometry, FOLLOW_REARM_PX);
}

/** A reader input that can move the transcript, seen before its scroll event lands. */
export type ReaderGesture =
  { kind: "wheel"; deltaY: number; zoom: boolean } | { kind: "key"; key: string; shift: boolean };

const KEYS_AWAY_FROM_END = new Set(["PageUp", "Home", "ArrowUp"]);

/** Gestures that cannot leave the tail must not strand a following view without a scroll event. */
export function readerGestureLeavesEnd(gesture: ReaderGesture, geometry: ScrollGeometry) {
  const upward =
    gesture.kind === "wheel"
      ? !gesture.zoom && gesture.deltaY < 0
      : KEYS_AWAY_FROM_END.has(gesture.key) || (gesture.key === " " && gesture.shift);
  return upward && geometry.scrollTop > 0;
}
