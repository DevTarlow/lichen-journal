'use strict';

// Developer-only demo journal. This is seeded by the "Reset + mock" header
// button so the calendar, companion rail, after-writing flow, and the vault
// threads agent can be exercised without typing entries or waiting for a model.
// Today (offsetDays: 0) is intentionally saved without metadata or a palette so
// that "Finish page" and **Look for threads** run live during a demo. Nothing
// here is imported by the packaged app path.

const DEMO_SEED_ENTRIES = Object.freeze([
  {
    offsetDays: -30,
    title: 'Saying yes before checking in',
    body: [
      'I agreed to help with two extra projects before I even finished my morning tea.',
      'By noon my shoulders were up near my ears and my jaw felt locked.',
      'I keep mistaking being needed for being steady.',
      'Tonight I sat on the back porch for ten minutes just listening to the rain hit the cedar fence.'
    ].join(' '),
    mood: 4,
    emotion: 'strained',
    summary: 'Overcommitted early in the day and noticed the physical tension of saying yes too quickly.',
    tags: ['boundaries', 'somatic', 'rest'],
    palette: { colors: ['#5B636A', '#8D99AE', '#C9B79C'], vibe: 'overcast slate' },
    reflection: {
      question: 'Where in your body did you first notice the yes felt too heavy?',
      answer: 'Right between my shoulder blades, about five minutes after I sent the reply.'
    }
  },
  {
    offsetDays: -20,
    title: 'Moss on the creek bench',
    body: [
      'Walked down to the creek trail before the fog lifted.',
      'The old cedar bench was damp with mist and covered in pale green lichen along the armrest.',
      'It struck me how slowly lichen grows, only millimeters a year, yet it never looks like it is falling behind.',
      'My breathing dropped into my belly for the first time all week.'
    ].join(' '),
    mood: 7,
    emotion: 'grounded',
    summary: 'An early fog walk by the creek brought a quiet reminder about slow, unhurried growth.',
    tags: ['nature', 'creek', 'slowness'],
    palette: { colors: ['#4A6B5D', '#8FA89B', '#D8D2C5'], vibe: 'morning lichen' }
  },
  {
    offsetDays: -16,
    title: 'Noise in the afternoon',
    body: [
      'Spent three hours answering messages that could have waited until Monday.',
      'My jaw tightened again around four o clock and I caught myself holding my breath while typing.',
      'When I finally closed the laptop, the house felt weirdly loud in its own silence.',
      'I need a clearer boundary around my afternoons.'
    ].join(' '),
    mood: 4,
    emotion: 'drained',
    summary: 'Reactive afternoon work brought back jaw tension and a desire for firmer boundaries.',
    tags: ['boundaries', 'somatic', 'work'],
    palette: { colors: ['#6B5E62', '#9E8F93', '#D4C5B9'], vibe: 'muted dusk' }
  },
  {
    offsetDays: -14,
    title: 'Letting the clay rest',
    body: [
      'Tried to trim a bowl in the studio too early and the rim warped under my fingers.',
      'My first instinct was to scrap the whole piece and start over out of frustration.',
      'Instead I wrapped it in damp linen and left it on the shelf to firm up overnight.',
      'Half of creative work is knowing when to stop touching it.'
    ].join(' '),
    mood: 6,
    emotion: 'patient',
    summary: 'Resisted forcing an unfinished clay piece and practiced stepping back.',
    tags: ['creative', 'patience', 'studio'],
    palette: { colors: ['#9C6B4E', '#C7A27C', '#E6DCCF'], vibe: 'raw stoneware' }
  },
  {
    offsetDays: -12,
    title: 'After the windstorm',
    body: [
      'Branches were scattered across the creek path after last night’s wind.',
      'I sat on the cedar bench for twenty minutes without my phone and watched the water clear.',
      'Nothing out here rushes to repair itself; the forest just lets the fallen wood become soil.',
      'I walked home slower than I left.'
    ].join(' '),
    mood: 8,
    emotion: 'peaceful',
    summary: 'A phone-free visit to the creek after a storm restored a sense of calm.',
    tags: ['nature', 'creek', 'rest'],
    palette: { colors: ['#3E5C54', '#7A9A8B', '#C9D6CE'], vibe: 'storm-washed pine' }
  },
  {
    offsetDays: -9,
    title: 'A small, honest no',
    body: [
      'Someone asked if I could take on a rushed weekend favor and I paused before answering.',
      'My shoulders started to creep up out of habit, so I took one slow breath and said I did not have the capacity.',
      'They were completely fine with it.',
      'I am surprised how much relief fits inside a single honest sentence.'
    ].join(' '),
    mood: 7,
    emotion: 'relieved',
    summary: 'Noticed the usual somatic tension, paused, and set a clean boundary without guilt.',
    tags: ['boundaries', 'somatic', 'growth'],
    palette: { colors: ['#5E7A6B', '#A3B899', '#E8DFCA'], vibe: 'open clearing' },
    reflection: {
      question: 'What made it possible to pause before answering this time?',
      answer: 'Feeling my shoulders lift reminded me of how drained I felt two weeks ago.'
    }
  },
  {
    offsetDays: -6,
    title: 'Trimming the bowl',
    body: [
      'Went back to the studio and the clay was finally leather-hard.',
      'The ribbon came off in clean curls and the foot ring sat level on the first try.',
      'Waiting did more for that piece than any amount of extra effort would have.',
      'I want to remember this feeling the next time I get impatient with my own pace.'
    ].join(' '),
    mood: 8,
    emotion: 'content',
    summary: 'Returning to the rested clay piece paid off with effortless, steady work.',
    tags: ['creative', 'patience', 'growth'],
    palette: { colors: ['#8C5A3C', '#C49A6C', '#EFE6D8'], vibe: 'warm terracotta' }
  },
  {
    offsetDays: -4,
    title: 'First frost on the fern',
    body: [
      'Silver frost outlined every fern frond along the creek trail this morning.',
      'The cedar bench was too cold to sit on for long, so I stood with my hands around my mug and watched my breath rise.',
      'Even in late autumn, the lichen on the wet stones looked bright and alive.',
      'Quiet seasons have their own kind of fullness.'
    ].join(' '),
    mood: 7,
    emotion: 'reflective',
    summary: 'An early frost walk highlighted the quiet vitality of slower seasons.',
    tags: ['nature', 'creek', 'slowness'],
    palette: { colors: ['#4F6D7A', '#8FA9B5', '#DCE4E8'], vibe: 'silver frost' }
  },
  {
    offsetDays: -2,
    title: 'Unclenched evening',
    body: [
      'Cooked soup from scratch with the radio off and noticed how quiet my mind felt.',
      'No tight jaw, no urge to check my inbox before bed.',
      'It feels like a few small habits are finally taking root underneath the surface.'
    ].join(' '),
    mood: 8,
    emotion: 'steady',
    summary: 'A quiet, unhurried evening showed signs that recent boundaries are taking hold.',
    tags: ['rest', 'somatic', 'growth'],
    palette: { colors: ['#6A7B67', '#A9B8A2', '#E9E2D0'], vibe: 'hearth sage' }
  },
  {
    offsetDays: -1,
    title: 'Sketching without a plan',
    body: [
      'Opened my sketchbook for twenty minutes with no goal of making anything usable.',
      'Drew the curve of a fern and a few loose shapes from the studio shelf.',
      'It felt good to make something that nobody ever has to see.'
    ].join(' '),
    mood: 7,
    emotion: 'curious',
    summary: 'Enjoyed low-pressure sketching purely for the pleasure of making.',
    tags: ['creative', 'rest'],
    palette: { colors: ['#7C6F5B', '#B5A895', '#EAE3D5'], vibe: 'linen ink' }
  },
  {
    offsetDays: 0,
    title: 'The pace of the cedar bench',
    body: [
      'I caught myself about to rush through a new creative idea this morning, shoulders creeping up just like they used to.',
      'Instead of forcing it, I walked down to the creek and sat on the cedar bench for ten minutes.',
      'Looking at the lichen on the wet stone reminded me that letting things rest is part of the work, not a delay.',
      'I came back inside with my jaw relaxed and said no to an extra meeting so I could protect the afternoon.'
    ].join(' '),
    // Leave mood, metadata, tags, and palette empty so "Finish page" runs live
    // in the demo and the vault threads agent has a real page to check.
    mood: null,
    emotion: null,
    summary: null,
    tags: [],
    palette: null
  }
]);

const DEMO_ENTRY_COUNT = DEMO_SEED_ENTRIES.length;

// The README screenshots need today's page to look finished and to show the
// Threads card with real links. "Reset + mock" never asks for this; the
// screenshot fixture opts in.
const FINISHED_TODAY = Object.freeze({
  mood: 8,
  emotion: 'steady',
  summary: 'A cedar-bench pause that slowed a rushed idea into steadier work.',
  tags: ['creek', 'patience', 'boundaries'],
  palette: { colors: ['#4F6D7A', '#8FA9B5', '#DCE4E8'], vibe: 'cedar shade' }
});

const FINISHED_TODAY_THREADS = Object.freeze({
  question: 'What changes when you let the work rest before you push it?',
  links: [
    {
      offsetDays: -12,
      anchor:
        'I sat on the cedar bench for twenty minutes without my phone and watched the water clear.',
      note: 'the bench as a place to slow down'
    },
    {
      offsetDays: -9,
      anchor: 'They were completely fine with it.',
      note: 'a boundary that held'
    }
  ]
});

// Local calendar date at noon so a daylight-saving change can never move the
// seeded day. A negative offset reaches into the past.
function dateForOffset(base, offsetDays) {
  const date = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 12, 0, 0, 0);
  date.setDate(date.getDate() + Number(offsetDays || 0));
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function dateAtOffset(base, days) {
  return dateForOffset(base, -Number(days || 0));
}

function hasSavedReading(entry) {
  return Boolean(
    entry.summary != null ||
      entry.emotion != null ||
      Number.isInteger(entry.mood) ||
      (Array.isArray(entry.tags) && entry.tags.length > 0)
  );
}

function seedMockJournal(
  vault,
  { now = new Date(), finishToday = false, withThreads = false } = {}
) {
  if (!vault || typeof vault.saveEntry !== 'function') {
    throw new Error('A vault is required to seed the demo journal.');
  }
  const dates = [];
  const unfinished = [];
  for (const entry of DEMO_SEED_ENTRIES) {
    const date = dateForOffset(now, entry.offsetDays);
    dates.push(date);
    vault.saveEntry({ date, title: entry.title, body: entry.body });

    // Today's demo page stays unfinished on purpose: no reading, no palette,
    // so the after-writing flow and the threads agent run live.
    if (!hasSavedReading(entry)) {
      unfinished.push(date);
      continue;
    }

    vault.applyMetadata(date, {
      summary: entry.summary,
      primary_emotion: entry.emotion,
      mood: entry.mood ?? null,
      tags: entry.tags,
      anchors: [],
      source: 'model'
    });
    if (entry.palette) {
      vault.applyPalette(date, {
        hex_colors: entry.palette.colors,
        vibe_name: entry.palette.vibe
      });
    }
    if (entry.reflection && entry.reflection.question) {
      vault.saveReflection(date, entry.reflection.question);
      if (entry.reflection.answer) {
        vault.saveReflectionAnswer(date, entry.reflection.question, entry.reflection.answer);
      }
    }
  }

  // Screenshot fixture only: finish today's page and record verified threads.
  // The demo reset leaves both alone so the live agent runs during a demo.
  const today = dateForOffset(now, 0);
  if (finishToday && vault.getEntry(today)) {
    vault.applyMetadata(today, {
      summary: FINISHED_TODAY.summary,
      primary_emotion: FINISHED_TODAY.emotion,
      mood: FINISHED_TODAY.mood,
      tags: FINISHED_TODAY.tags,
      anchors: [],
      source: 'model'
    });
    vault.applyPalette(today, {
      hex_colors: FINISHED_TODAY.palette.colors,
      vibe_name: FINISHED_TODAY.palette.vibe
    });
    const index = unfinished.indexOf(today);
    if (index !== -1) unfinished.splice(index, 1);
  }
  if (withThreads && vault.getEntry(today)) {
    vault.saveThreads(today, {
      question: FINISHED_TODAY_THREADS.question,
      links: FINISHED_TODAY_THREADS.links.map((link) => ({
        date: dateForOffset(now, link.offsetDays),
        anchor: link.anchor,
        note: link.note
      }))
    });
  }

  return { count: dates.length, dates, unfinished };
}

module.exports = {
  DEMO_SEED_ENTRIES,
  DEMO_ENTRY_COUNT,
  dateForOffset,
  dateAtOffset,
  seedMockJournal
};
