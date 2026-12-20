import {
  DECORATION_SLOTS,
  itemDefinition,
  type InventorySlot,
  type ProgressRefusal,
} from '@pet-agent/protocol';

/** Whether an item may go into a slot (`null` = take off / put away). */
export function slotRefusal(itemId: string, slot: InventorySlot | null): ProgressRefusal | null {
  const def = itemDefinition(itemId);
  if (!def) return 'wrong_slot';
  if (slot === null) return null;
  switch (def.kind) {
    case 'accessory':
      return slot === def.slot ? null : 'wrong_slot';
    case 'home':
      return slot === 'home' ? null : 'wrong_slot';
    case 'decoration':
      return (DECORATION_SLOTS as readonly string[]).includes(slot) ? null : 'wrong_slot';
  }
}
