// A made-up family for exploring the app (the same one as the design mockups).

import { mutate, newPerson, newUnion, newLink } from './model.js';

/** A date in `year` that falls `days` from today, so the sample always has birthdays coming up. */
function soon(year, days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const pad = (n) => String(n).padStart(2, '0');
  return `${year}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function loadSample() {
  return mutate((s) => {
    const add = (given, family, gender, born, extra = {}) => newPerson({ given, family, gender, born, ...extra });
    const krishnan = add('Krishnan', 'Raman', 'male', '1938', { living: false, died: '2015', birthPlace: 'Madurai, India' });
    const lakshmi = add('Lakshmi', 'Raman', 'female', soon(1942, 12), { nakshatra: '7', rasi: '3', occupation: 'Retired teacher', nativePlace: 'Madurai', kulaDeivam: 'Meenakshi Amman', livesIn: 'Madurai, India' });
    const robert = add('Robert', 'Hale', 'male', '1940-02-14', { middle: 'James', livesIn: 'Leeds, UK' });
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
    const priya = add('Priya', 'Suresh', 'female', soon(1994, 3), { livesIn: 'Chennai, India', notes: 'Teaches Bharatanatyam.' });
    const arun = add('Arun', 'Raman', 'male', '1995', { livesIn: 'Toronto, Canada' });
    const meera = add('Meera', 'Raman', 'female', soon(1998, 41), { livesIn: 'Toronto, Canada' });
    const daniel = add('Daniel', 'Okafor', 'male', '1997', { livesIn: 'Toronto, Canada' });
    const sam = add('Sam', 'Hale', 'male', '2005', { livesIn: 'Manchester, UK', relStatus: 'single' });
    const maya = add('Maya', 'Okafor-Raman', 'female', soon(2025, 0), { livesIn: 'Toronto, Canada' });

    const kl = newUnion([krishnan, lakshmi], { status: 'married', since: '1962' });
    const rm = newUnion([robert, margaret], { status: 'married', since: '1966' });
    const ks = newUnion([suresh, kavitha], { status: 'married' });
    const va = newUnion([vijay, anne], { status: 'married', since: soon(1993, 20) });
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
