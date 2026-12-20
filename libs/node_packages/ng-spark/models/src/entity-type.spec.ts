import { describe, expect, it } from 'vitest';
import { findEntityType } from './entity-type';

const car = { id: '2F0B6A7C-0000-0000-0000-000000000001', alias: 'car' };
const person = { id: '2f0b6a7c-0000-0000-0000-000000000002' };

describe('findEntityType', () => {
  it('finds a type by its id or its alias, in any case, as the server does', () => {
    expect(findEntityType([person, car], 'car')).toBe(car);
    expect(findEntityType([person, car], 'Car')).toBe(car);
    expect(findEntityType([person, car], car.id.toLowerCase())).toBe(car);
    expect(findEntityType([person, car], person.id.toUpperCase())).toBe(person);
  });

  it('finds nothing for another name, also among types without an alias', () => {
    expect(findEntityType([person, car], 'person')).toBeNull();
    expect(findEntityType([person], '')).toBeNull();
    expect(findEntityType([], 'car')).toBeNull();
  });
});
