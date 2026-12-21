import { Face3D } from './generated/entities/solid';
import { XYZ } from './generated/math/points';

// A 3D face has four corners, and one of three has its last one twice.

/** The corners of a 3D face, three or four. */
export function faceCorners({ firstCorner, secondCorner, thirdCorner, fourthCorner }: Face3D): XYZ[] {
  const three = thirdCorner.x === fourthCorner.x && thirdCorner.y === fourthCorner.y && thirdCorner.z === fourthCorner.z;
  return [firstCorner, secondCorner, thirdCorner, ...(three ? [] : [fourthCorner])];
}

/** Gives a 3D face three or four corners. */
export function setFaceCorners(face: Face3D, [first, second, third, fourth = third]: readonly XYZ[]): void {
  face.firstCorner = first;
  face.secondCorner = second;
  face.thirdCorner = third;
  face.fourthCorner = new XYZ(fourth.x, fourth.y, fourth.z);
}
