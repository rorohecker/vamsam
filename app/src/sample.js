// A made-up family for exploring the app (the same one as the design mockups).

import { mutate, newPerson, newUnion, newLink } from './model.js';

export function loadSample() {
  return mutate((s) => {
    const add = (given, family, gender, born, extra = {}) => newPerson({ given, family, gender, born, ...extra });
    const krishnan = add('Krishnan', 'Raman', 'male', '1938', { living: false, died: '2015', birthPlace: 'Madurai, India' });
    const lakshmi = add('Lakshmi', 'Raman', 'female', '1942', { livesIn: 'Madurai, India' });
    const robert = add('Robert', 'Hale', 'male', '1940', { livesIn: 'Leeds, UK' });
    const margaret = add('Margaret', 'Hale', 'female', '1943', { living: false, died: '2019', birthPlace: 'Leeds, UK' });
    const kavitha = add('Kavitha', 'Suresh', 'female', '1966', {
      birthName: 'Kavitha Raman',
      livesIn: 'Chennai, India',
      notes: 'Makes the murukku every Deepavali. Ask her about the old Madurai house.',
    });
    const suresh = add('Suresh', 'Kumar', 'male', '1963', { livesIn: 'Chennai, India' });
    const vijay = add('Vijay', 'Raman', 'male', '1969', { livesIn: 'Toronto, Canada' });
    const anne = add('Anne', 'Raman', 'female', '1971', { birthName: 'Anne Hale', livesIn: 'Toronto, Canada' });
    const david = add('David', 'Hale', 'male', '1974', { livesIn: 'Manchester, UK' });
    const claire = add('Claire', 'Bennett', 'female', '1976', { livesIn: 'Manchester, UK' });
    const priya = add('Priya', 'Suresh', 'female', '1994', { livesIn: 'Chennai, India', notes: 'Teaches Bharatanatyam.' });
    const arun = add('Arun', 'Raman', 'male', '1995', { livesIn: 'Toronto, Canada' });
    const meera = add('Meera', 'Raman', 'female', '1998', { livesIn: 'Toronto, Canada' });
    const daniel = add('Daniel', 'Okafor', 'male', '1997', { livesIn: 'Toronto, Canada' });
    const sam = add('Sam', 'Hale', 'male', '2005', { livesIn: 'Manchester, UK' });
    const maya = add('Maya', 'Okafor-Raman', 'female', '2025', { livesIn: 'Toronto, Canada' });

    const kl = newUnion([krishnan, lakshmi], { status: 'married', since: '1962' });
    const rm = newUnion([robert, margaret], { status: 'married', since: '1966' });
    const ks = newUnion([suresh, kavitha], { status: 'married' });
    const va = newUnion([vijay, anne], { status: 'married', since: '1993' });
    const dc = newUnion([david, claire], { status: 'divorced' });
    const md = newUnion([meera, daniel], { status: 'married', since: '2023' });
    newLink(kavitha, kl);
    newLink(vijay, kl);
    newLink(anne, rm);
    newLink(david, rm);
    newLink(priya, ks);
    newLink(arun, va);
    newLink(meera, va);
    newLink(sam, dc, 'adopted');
    newLink(maya, md);
    return meera;
  });
}
