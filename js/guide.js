/* "How to" guides for common lifts: written cues plus a start and end photo.
   The cues are general technique notes, not personal advice. Photos are loaded from the open
   free-exercise-db project (github.com/yuhonas/free-exercise-db, published as public domain)
   and saved on the device so they also show with no connection. */
(function () {
  'use strict';
  var D = self.Daybook = self.Daybook || {};
  var G = D.Guide = {};
  var PHOTO_BASE = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/';
  var PHOTO_CACHE = 'guide-photos-1';
  G.photoBase = PHOTO_BASE;
  G.photoCache = PHOTO_CACHE;

  // title, photo folder, photo caveat, set-up, the movement, cues, common mistake
  var GUIDES = {
    'back-squat': { title: 'Back squat', photo: 'Barbell_Squat',
      setup: ['Bar across the upper back, not the neck. Hands just outside the shoulders.', 'Feet about shoulder width, toes turned out slightly.', 'Big breath in and brace the stomach before each rep.'],
      move: ['Break at the hips and knees together and sit down between your heels.', 'Go to thighs parallel, or as deep as you can with a flat back.', 'Drive up through the whole foot. Breathe out near the top.'],
      cues: ['Knees track over the toes; don\'t let them cave in.', 'Heels stay down.', 'Chest and hips rise at the same speed.'],
      avoid: 'The lower back rounding at the bottom. If it does, stop a little higher.' },
    'goblet-squat': { title: 'Goblet squat', photo: 'Goblet_Squat', photoNote: 'The photo uses a kettlebell. A dumbbell held on end works the same way.',
      setup: ['Hold one dumbbell upright against the chest, hands cupping the top end.', 'Feet shoulder width or a little wider, toes slightly out.', 'Elbows tucked under the weight.'],
      move: ['Sit straight down between the heels, keeping the chest tall.', 'Elbows pass inside the knees at the bottom.', 'Stand up by pushing the floor away.'],
      cues: ['Keep the weight touching the chest.', 'Heels down, knees out.'],
      avoid: 'Tipping forward and letting the weight drift away from the body.' },
    'db-rdl': { title: 'DB Romanian deadlift (above knee)', photo: 'Stiff-Legged_Dumbbell_Deadlift', photoNote: 'The photo goes lower than this version. Stop when the dumbbells are just above the knees.',
      setup: ['Stand tall, a dumbbell in each hand in front of the thighs.', 'Feet hip width, knees soft, not locked.', 'Shoulders back, stomach braced.'],
      move: ['Push the hips straight back as if closing a door behind you.', 'Let the dumbbells slide down the thighs to just above the knees.', 'Squeeze the glutes to stand back up.'],
      cues: ['The back stays flat; all the movement comes from the hips.', 'Feel the stretch in the hamstrings, not the lower back.', 'Weights stay close to the legs.'],
      avoid: 'Turning it into a squat, or rounding the back to reach lower.' },
    'rdl': { title: 'Barbell Romanian deadlift', photo: 'Romanian_Deadlift',
      setup: ['Take the bar from the rack at mid-thigh height, hands just outside the legs.', 'Feet hip width, knees soft.', 'Brace and pull the shoulders back.'],
      move: ['Push the hips back and slide the bar down the thighs.', 'Stop around mid-shin, or sooner if the back starts to round.', 'Drive the hips forward to stand.'],
      cues: ['Bar stays in contact with the legs.', 'Shins stay nearly vertical.', 'Flat back from start to finish.'],
      avoid: 'Bending the knees more to get lower. Depth comes from the hips going back.' },
    'rack-pull': { title: 'Rack pull', photo: 'Rack_Pulls',
      setup: ['Set the safety pins so the bar rests at the height named for this rung: at the knee, or just below it.', 'Feet hip width, shins close to the bar, hands just outside the legs.', 'Hips back, chest up, back flat. Take the slack out of the bar before lifting.'],
      move: ['Push the floor away and stand up, hips and shoulders rising together.', 'Finish tall with the glutes squeezed. Don\'t lean back.', 'Lower under control to the pins. Reset fully before each rep.'],
      cues: ['Bar stays against the legs.', 'Brace before every rep.', 'Arms are straight hooks; don\'t pull with the elbows.'],
      avoid: 'Bouncing the bar off the pins, or jerking it up with a rounded back.' },
    'deadlift': { title: 'Deadlift from the floor', photo: 'Barbell_Deadlift',
      setup: ['Bar over the middle of the foot, feet hip width.', 'Bend down and grip just outside the legs, then bring the shins to the bar.', 'Chest up, back flat, shoulders slightly ahead of the bar. Take the slack out.'],
      move: ['Push the floor away. The bar travels straight up the legs.', 'Stand tall and squeeze the glutes. Don\'t lean back.', 'Lower by sending the hips back first, then bend the knees. Reset each rep.'],
      cues: ['Brace hard before the bar leaves the floor.', 'Hips and shoulders rise together.', 'Bar stays touching the body.'],
      avoid: 'Hips shooting up first so the back does all the work.' },
    'reverse-lunge': { title: 'DB reverse lunge', photo: 'Dumbbell_Rear_Lunge',
      setup: ['Stand tall, a dumbbell in each hand at your sides.', 'Feet hip width.'],
      move: ['Take a long step straight back and lower until the back knee is just off the floor.', 'Front shin stays close to vertical.', 'Push through the front foot to return to standing.'],
      cues: ['Torso stays upright.', 'Front knee tracks over the toes.', 'Keep the feet on two tracks, not one line, for balance.'],
      avoid: 'Pushing off the back foot. The front leg does the work.' },
    'split-squat': { title: 'DB split squat', photo: 'Split_Squat_with_Dumbbells', photoNote: 'The photo has the back foot raised on a bench. Keep yours on the floor.',
      setup: ['Stand in a long stride, feet hip width apart side to side.', 'Dumbbells at your sides, back heel off the floor.'],
      move: ['Lower straight down until the back knee is just above the floor.', 'Drive up through the front foot. The feet don\'t move between reps.', 'Finish all reps on one side, then switch.'],
      cues: ['Most of the weight is on the front leg.', 'Torso tall, hips square to the front.', 'Front knee over the toes.'],
      avoid: 'A stance so short that the front heel lifts.' },
    'calf-raise': { title: 'Standing DB calf raise', photo: 'Standing_Dumbbell_Calf_Raise',
      setup: ['Stand with the balls of the feet on a plate or step, heels hanging off.', 'Dumbbells at your sides. Touch the rack lightly for balance if needed.'],
      move: ['Rise as high as you can onto the balls of the feet. Pause one second.', 'Lower slowly until the heels drop below the step.'],
      cues: ['Full stretch at the bottom, full squeeze at the top.', 'Knees stay straight but not locked.'],
      avoid: 'Bouncing through short, fast reps.' },
    'dead-bug': { title: 'Dead bug', photo: 'Dead_Bug',
      setup: ['Lie on your back, arms straight up, hips and knees bent to 90 degrees.', 'Press the lower back gently into the floor.'],
      move: ['Slowly lower one arm overhead and straighten the opposite leg toward the floor.', 'Stop before the lower back lifts. Return and switch sides.', 'Breathe out as the limbs go down.'],
      cues: ['The lower back stays in contact with the floor the whole time.', 'Slow beats fast.'],
      avoid: 'The back arching as the leg extends. Shorten the reach if it does.' },
    'hip-thrust': { title: 'Hip thrust', photo: 'Barbell_Hip_Thrust',
      setup: ['Upper back against the long edge of a bench, the edge just below the shoulder blades.', 'Bar or dumbbell across the hip crease, padded. Feet flat, about hip width.', 'At the top your shins should be vertical; adjust the feet until they are.'],
      move: ['Drive through the heels and lift the hips until the body is level from shoulder to knee.', 'Squeeze the glutes for one second.', 'Lower under control.'],
      cues: ['Chin tucked, eyes forward, ribs down.', 'Finish with the glutes, not by arching the back.'],
      avoid: 'Over-arching the lower back at the top.' },
    'farmer-carry': { title: 'Farmer carry', photo: 'Farmers_Walk', photoNote: 'The photo uses carry handles. Heavy dumbbells work the same way.',
      setup: ['A heavy dumbbell beside each foot.', 'Hinge down with a flat back and pick them up like a deadlift.'],
      move: ['Stand tall and walk with short, quick steps for the set time.', 'Turn around carefully if space is short.', 'Set the weights down with the same flat-back hinge.'],
      cues: ['Shoulders back and down, not shrugged.', 'Stay tall; don\'t lean to either side.', 'Grip hard.'],
      avoid: 'Rounding the back when picking the weights up or putting them down.' },
    'db-bench': { title: 'Flat DB bench press', photo: 'Dumbbell_Bench_Press',
      setup: ['Sit with the dumbbells on your thighs, then lie back and bring them to the chest.', 'Feet flat on the floor. Shoulder blades pulled back and down into the bench.', 'Start with the dumbbells above the chest, arms straight.'],
      move: ['Lower until the upper arms are about level with the bench.', 'Press up and slightly together.'],
      cues: ['Elbows about 45 degrees from the body, not flared straight out.', 'Wrists stacked over elbows.', 'Shoulder blades stay pinned back.'],
      avoid: 'Elbows flared to 90 degrees, which loads the front of the shoulder.' },
    'incline-press': { title: 'Incline DB press', photo: 'Incline_Dumbbell_Press',
      setup: ['Bench at about 30 degrees.', 'Shoulder blades back and down, feet flat.', 'Dumbbells above the upper chest, arms straight.'],
      move: ['Lower to the sides of the upper chest.', 'Press up over the shoulders, not toward the face.'],
      cues: ['Elbows about 45 degrees from the body.', 'Keep the lower back\'s natural curve; don\'t arch off the bench.'],
      avoid: 'Setting the bench too steep, which turns it into a shoulder press.' },
    'one-arm-row': { title: 'One-arm DB row', photo: 'One-Arm_Dumbbell_Row',
      setup: ['One hand and the same-side knee on a bench, other foot on the floor.', 'Back flat and roughly level with the floor.', 'Dumbbell hanging straight down from the shoulder.'],
      move: ['Pull the elbow up and back toward the hip.', 'Pause briefly at the top, then lower until the arm is straight.'],
      cues: ['Lead with the elbow, not the hand.', 'Shoulders stay square to the floor.', 'Let the shoulder blade move.'],
      avoid: 'Twisting the torso to heave the weight up.' },
    'chest-row': { title: 'Chest-supported DB row', photo: 'Dumbbell_Incline_Row',
      setup: ['Bench at about 30 to 45 degrees. Lie face down with the chest on the pad.', 'Feet on the floor behind you, dumbbells hanging straight down.'],
      move: ['Pull both elbows up and back, squeezing the shoulder blades together.', 'Pause, then lower until the arms are straight.'],
      cues: ['Chest stays on the pad for the whole set.', 'Neck in line with the spine.'],
      avoid: 'Lifting the chest off the pad to finish the rep.' },
    'overhead-press': { title: 'Half-kneeling DB overhead press', photo: 'Dumbbell_One-Arm_Shoulder_Press', photoNote: 'The photo is standing. Do yours with one knee on the floor.',
      setup: ['Kneel on one knee, the other foot flat in front. The dumbbell goes in the hand on the kneeling side.', 'Squeeze the glute of the kneeling leg and brace the stomach.', 'Dumbbell at the shoulder, palm facing in.'],
      move: ['Press straight up until the arm is beside the ear.', 'Lower under control to the shoulder.', 'Finish the reps, then switch sides and knees.'],
      cues: ['Ribs down; don\'t lean back.', 'Forearm stays vertical.'],
      avoid: 'Arching the lower back to get the weight up. If that happens, the weight is too heavy.' },
    'chin-up': { title: 'Chin-up', photo: 'Chin-Up',
      setup: ['Grip the bar with palms facing you, hands shoulder width.', 'Hang with straight arms and a lightly braced body.'],
      move: ['Pull the shoulder blades down first, then drive the elbows toward the ribs.', 'Bring the chin over the bar.', 'Lower all the way to straight arms under control.'],
      cues: ['Chest up toward the bar.', 'Legs still; no kicking.', 'Count only clean reps.'],
      avoid: 'Half reps, or swinging to get over the bar.' },
    'inverted-row': { title: 'Inverted row', photo: 'Inverted_Row',
      setup: ['Set a bar in the rack at about waist height.', 'Lie under it and grip slightly wider than the shoulders.', 'Body straight from heels to head, heels on the floor.'],
      move: ['Pull the chest to the bar.', 'Pause, then lower until the arms are straight.'],
      cues: ['Hips stay up; the body moves as one plank.', 'Squeeze the shoulder blades together at the top.', 'Bend the knees to make it easier.'],
      avoid: 'Hips sagging, or reaching with the chin.' },
    'push-up': { title: 'Push-up', photo: 'Pushups',
      setup: ['Hands slightly wider than the shoulders, fingers forward.', 'Body in a straight line from heels to head. Glutes and stomach tight.'],
      move: ['Lower until the chest is just above the floor.', 'Press back up to straight arms.'],
      cues: ['Elbows about 45 degrees from the body.', 'Hips neither sag nor pike.'],
      avoid: 'Reaching with the head and stopping short of full depth.' },
    'lateral-raise': { title: 'DB lateral raise', photo: 'Side_Lateral_Raise',
      setup: ['Stand tall, light dumbbells at your sides, slight bend in the elbows.', 'Lean forward a few degrees.'],
      move: ['Raise the arms out to the sides until they reach shoulder height.', 'Lower slowly.'],
      cues: ['Lead with the elbows.', 'Shoulders stay down, away from the ears.', 'Stop at shoulder height.'],
      avoid: 'Swinging the weight up with the body. Go lighter.' },
    'hammer-curl': { title: 'DB hammer curl', photo: 'Hammer_Curls',
      setup: ['Stand tall, dumbbells at your sides, palms facing each other.'],
      move: ['Curl the weights up, keeping the palms facing in the whole way.', 'Lower slowly to straight arms.'],
      cues: ['Elbows stay pinned at your sides.', 'No leaning back.'],
      avoid: 'Swinging the elbows forward to finish the rep.' },
    'db-curl': { title: 'DB curl', photo: 'Dumbbell_Bicep_Curl',
      setup: ['Stand tall, dumbbells at your sides, palms facing forward.'],
      move: ['Curl the weights up toward the shoulders.', 'Lower slowly until the arms are straight.'],
      cues: ['Elbows stay at your sides.', 'Full stretch at the bottom of every rep.'],
      avoid: 'Rocking the body to move the weight.' },
    'lying-triceps': { title: 'Lying DB triceps extension', photo: 'Lying_Dumbbell_Tricep_Extension',
      setup: ['Lie on a bench, a dumbbell in each hand, arms straight above the shoulders, palms facing each other.'],
      move: ['Bend only at the elbows and lower the dumbbells beside the ears.', 'Straighten the arms back to the start.'],
      cues: ['Upper arms stay still and vertical.', 'Elbows point at the ceiling, not out to the sides.'],
      avoid: 'Elbows flaring wide, or the upper arms drifting back and forth.' },
    'overhead-triceps': { title: 'DB overhead triceps extension', photo: 'Standing_Dumbbell_Triceps_Extension',
      setup: ['Hold one dumbbell overhead with both hands cupping the top end.', 'Stand or sit tall, ribs down.'],
      move: ['Lower the dumbbell behind the head by bending the elbows.', 'Press back up to straight arms.'],
      cues: ['Elbows point forward and stay close to the head.', 'Don\'t arch the lower back.'],
      avoid: 'Going heavy. If the shoulder pinches, use the lying version.' },
    'pull-apart': { title: 'Band pull-apart', photo: 'Band_Pull_Apart',
      setup: ['Hold a light band at chest height, arms straight, hands shoulder width.'],
      move: ['Pull the band apart until it touches the chest.', 'Return slowly.'],
      cues: ['Squeeze the shoulder blades together.', 'Shoulders stay down. Arms stay straight.'],
      avoid: 'Shrugging, or leaning back to finish.' },
    'external-rotation': { title: 'Band external rotation', photo: 'External_Rotation_with_Band',
      setup: ['Anchor a light band at elbow height and stand side-on to it.', 'Hold the band in the far hand, elbow bent 90 degrees and tucked against your side.'],
      move: ['Rotate the forearm outward, away from the body, as far as is comfortable.', 'Return slowly.', 'Finish the reps, then turn around for the other arm.'],
      cues: ['The elbow stays glued to your side.', 'Small, controlled range.'],
      avoid: 'Using a strong band. This is a light movement for the back of the shoulder.' }
  };

  // Which guides apply to an exercise name. A superset such as "curl + triceps extension" gets both.
  var MATCH = [
    [/goblet squat/, 'goblet-squat'], [/back squat/, 'back-squat'], [/db rdl/, 'db-rdl'], [/barbell rdl/, 'rdl'],
    [/rack pull/, 'rack-pull'], [/floor deadlift/, 'deadlift'], [/reverse lunge/, 'reverse-lunge'], [/split squat/, 'split-squat'],
    [/calf raise/, 'calf-raise'], [/dead bug/, 'dead-bug'], [/hip thrust/, 'hip-thrust'], [/farmer carry/, 'farmer-carry'],
    [/flat db (bench )?press/, 'db-bench'], [/incline db press/, 'incline-press'], [/one-arm db row/, 'one-arm-row'],
    [/chest-supported/, 'chest-row'], [/overhead press/, 'overhead-press'], [/chin-up/, 'chin-up'], [/inverted row/, 'inverted-row'],
    [/push-up/, 'push-up'], [/lateral raise/, 'lateral-raise'], [/hammer curl/, 'hammer-curl'], [/db curl/, 'db-curl'],
    [/lying db triceps/, 'lying-triceps'], [/overhead triceps/, 'overhead-triceps'], [/pull-apart/, 'pull-apart'],
    [/external rotation/, 'external-rotation']
  ];

  G.find = function (name) {
    var low = String(name || '').toLowerCase();
    var hits = [];
    MATCH.forEach(function (m) {
      var at = low.search(m[0]);
      if (at >= 0) hits.push({ at: at, id: m[1] });
    });
    hits.sort(function (a, b) { return a.at - b.at; });
    return hits.map(function (h) { return GUIDES[h.id]; });
  };

  G.photos = function (guide) {
    return [PHOTO_BASE + guide.photo + '/0.jpg', PHOTO_BASE + guide.photo + '/1.jpg'];
  };

  G.allPhotos = function () {
    var out = [];
    Object.keys(GUIDES).forEach(function (id) { out = out.concat(G.photos(GUIDES[id])); });
    return out;
  };

  // Save every photo on the device, a few at a time, skipping ones already saved.
  // Resolves with { saved, total }. Safe to call again; it only fetches what is missing.
  G.savePhotos = function (onProgress) {
    var all = G.allPhotos();
    if (!('caches' in self)) return Promise.resolve({ saved: 0, total: all.length });
    return caches.open(PHOTO_CACHE).then(function (cache) {
      var saved = 0, i = 0;
      function one() {
        if (i >= all.length) return Promise.resolve();
        var url = all[i++];
        return cache.match(url).then(function (hit) {
          if (hit) { saved++; return; }
          if (!navigator.onLine) return;
          return fetch(url, { mode: 'cors' }).then(function (res) {
            if (res.ok) { saved++; return cache.put(url, res); }
          }).catch(function () {});
        }).then(function () {
          if (onProgress) onProgress(saved, all.length);
          return one();
        });
      }
      return Promise.all([one(), one(), one()]).then(function () { return { saved: saved, total: all.length }; });
    });
  };

  /* ---------- The pop-up ---------- */
  var overlay = null, lastFocus = null;

  function close() {
    if (!overlay) return;
    overlay.remove();
    overlay = null;
    document.body.style.overflow = '';
    document.removeEventListener('keydown', onKey);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  function onKey(ev) { if (ev.key === 'Escape') close(); }

  function list(el, title, items) {
    var kids = items.map(function (t) { return el('li', { text: t }); });
    return el('div', { class: 'gsec' }, [el('h3', { text: title }), el('ul', {}, kids)]);
  }

  G.open = function (name) {
    var el = D.el;
    var guides = G.find(name);
    close();
    lastFocus = document.activeElement;
    var body = el('div', { class: 'gbody' });
    if (!guides.length) {
      body.appendChild(el('p', { text: 'There is no guide for this movement yet.' }));
    }
    guides.forEach(function (g) {
      var photos = G.photos(g);
      var fig = el('div', { class: 'gphotos' }, photos.map(function (src, i) {
        var img = el('img', { src: src, alt: g.title + (i === 0 ? ': start position' : ': end position'), loading: 'eager' });
        var cap = el('span', { text: i === 0 ? 'Start' : 'End' });
        var box = el('figure', {}, [img, cap]);
        img.addEventListener('error', function () {
          box.className = 'missing';
          cap.textContent = (i === 0 ? 'Start' : 'End') + ' photo not saved yet. Open this once with a connection.';
        });
        return box;
      }));
      var sec = el('section', { class: 'guide' }, [
        el('h2', { text: g.title }),
        fig,
        g.photoNote ? el('p', { class: 'note', text: g.photoNote }) : null,
        list(el, 'Set up', g.setup),
        list(el, 'The movement', g.move),
        list(el, 'Keep in mind', g.cues),
        el('p', { class: 'note warn', text: 'Common mistake: ' + g.avoid })
      ]);
      body.appendChild(sec);
    });
    body.appendChild(el('p', { class: 'note', text: 'A sharp catch or pinch means stop the set and use the easier version. The full list is under "When to stop".' }));

    var closeBtn = el('button', { type: 'button', text: 'Close', onclick: close });
    overlay = el('div', { class: 'goverlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'How to do this exercise' }, [
      el('div', { class: 'gsheet' }, [
        el('div', { class: 'ghead' }, [el('strong', { text: 'How to' }), closeBtn]),
        body
      ])
    ]);
    overlay.addEventListener('click', function (ev) { if (ev.target === overlay) close(); });
    document.body.appendChild(overlay);
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    closeBtn.focus();
  };
})();
