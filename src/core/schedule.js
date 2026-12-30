export const INTERVALS = [5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function scheduleProblem(schedule) {
  if (!schedule || schedule.type === 'manual') return null;
  const timeOk = /^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.time || '');
  switch (schedule.type) {
    case 'interval':
      return INTERVALS.includes(schedule.minutes) ? null : 'Pick one of the listed intervals.';
    case 'hourly':
      return Number.isInteger(schedule.minute) && schedule.minute >= 0 && schedule.minute < 60 ? null : 'Minute must be between 0 and 59.';
    case 'daily':
      return timeOk ? null : 'Enter a time, such as 08:00.';
    case 'weekly':
      if (!Array.isArray(schedule.days) || !schedule.days.length || schedule.days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) return 'Pick at least one day.';
      return timeOk ? null : 'Enter a time, such as 08:00.';
    case 'monthly':
      if (!Number.isInteger(schedule.day) || schedule.day < 1 || schedule.day > 31) return 'Day must be between 1 and 31.';
      return timeOk ? null : 'Enter a time, such as 08:00.';
    default:
      return 'Pick how often this runs.';
  }
}

/** Every schedule becomes a list of clock slots, which both launchd and nextRuns understand. */
export function calendarSlots(schedule) {
  const [hour, minute] = (schedule.time || '0:0').split(':').map(Number);
  switch (schedule.type) {
    case 'interval': {
      const { minutes } = schedule;
      if (minutes < 60) return Array.from({ length: 60 / minutes }, (_, i) => ({ minute: i * minutes }));
      if (minutes === 60) return [{ minute: 0 }];
      return Array.from({ length: 1440 / minutes }, (_, i) => ({ hour: (i * minutes) / 60, minute: 0 }));
    }
    case 'hourly': return [{ minute: schedule.minute }];
    case 'daily': return [{ hour, minute }];
    case 'weekly': return [...schedule.days].sort().map((weekday) => ({ weekday, hour, minute }));
    case 'monthly': return [{ day: schedule.day, hour, minute }];
    default: return [];
  }
}

export function nextRuns(schedule, count = 3, from = new Date()) {
  if (!schedule || schedule.type === 'manual' || scheduleProblem(schedule)) return [];
  const slots = calendarSlots(schedule);
  const found = [];
  for (let offset = 0; found.length < count && offset < 800; offset++) {
    const day = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset);
    const times = [];
    for (const slot of slots) {
      if (slot.weekday !== undefined && slot.weekday !== day.getDay()) continue;
      if (slot.day !== undefined && slot.day !== day.getDate()) continue;
      const hours = slot.hour === undefined ? Array.from({ length: 24 }, (_, i) => i) : [slot.hour];
      for (const hour of hours) times.push(new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, slot.minute));
    }
    times.sort((a, b) => a - b);
    for (const time of times) if (time > from && found.length < count) found.push(time);
  }
  return found;
}

/** Shows a time the way this computer does, such as 8:00 AM or 08:00. */
const clock = (time) => new Date(`2000-01-01T${time}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function describeSchedule(schedule) {
  if (!schedule || schedule.type === 'manual') return 'Only when you start it';
  if (scheduleProblem(schedule)) return 'Schedule not finished';
  switch (schedule.type) {
    case 'interval': {
      if (schedule.minutes < 60) return `Every ${schedule.minutes} minutes`;
      return schedule.minutes === 60 ? 'Every hour, on the hour' : `Every ${schedule.minutes / 60} hours`;
    }
    case 'hourly': return `Every hour at :${String(schedule.minute).padStart(2, '0')}`;
    case 'daily': return `Every day at ${clock(schedule.time)}`;
    case 'weekly': {
      const days = [...schedule.days].sort();
      if (days.length === 7) return `Every day at ${clock(schedule.time)}`;
      if (days.join() === '1,2,3,4,5') return `Weekdays at ${clock(schedule.time)}`;
      return `${days.map((day) => DAYS[day].slice(0, 3)).join(', ')} at ${clock(schedule.time)}`;
    }
    default: return `Day ${schedule.day} of each month at ${clock(schedule.time)}`;
  }
}
