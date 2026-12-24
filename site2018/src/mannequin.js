import fs from 'node:fs';
import path from 'node:path';

export const MANNEQUIN_USER = -1;
const FACE = 8560971;
const WHITE = 1;
const SHIRT = 1899999001;
const PANTS = 1899999002;
const PICTURE = 10;

const CLOTHES = {
  [SHIRT]: { kind: 'Shirt', property: 'ShirtTemplate', name: 'Clothing', file: 'shirt.png' },
  [PANTS]: { kind: 'Pants', property: 'PantsTemplate', name: 'Clothing', file: 'pants.png' },
};

export const MANNEQUIN_LOOK = {
  type: 'R15',
  assets: [{ id: FACE, type: 18 }, { id: SHIRT, type: 11 }, { id: PANTS, type: 12 }],
  colors: Object.fromEntries(['head', 'torso', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg'].map((p) => [p, WHITE])),
  scales: { height: 1, width: 1, head: 1, proportion: 0, bodyType: 0 },
};

export function createMannequin({ dir, origin }) {
  return function file(id) {
    const cloth = CLOTHES[id];
    if (cloth) {
      return Buffer.from(`<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" version="4"><External>null</External><External>nil</External><Item class="${cloth.kind}" referent="RBX0"><Properties><Content name="${cloth.property}"><url>${origin}/asset/?id=${id + PICTURE}</url></Content><string name="Name">${cloth.name}</string></Properties></Item></roblox>`);
    }
    const picture = CLOTHES[id - PICTURE];
    return picture ? fs.readFileSync(path.join(dir, picture.file)) : null;
  };
}
