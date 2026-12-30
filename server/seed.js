// Starting content. Address, phone, hours and the first price in four categories come from the
// reference page; every other price and duration is a placeholder for the owner to edit.
export const photo = (id) => `https://images.unsplash.com/photo-${id}`;

export const settings = {
  preview_mode: true,
  salon_name: 'LR7 Unisex Salon',
  tagline: 'Hair, skin and grooming',
  address_lines: '248 Mercer Street, Suite 2B\nNew York, NY 10012',
  phone: '+12125550178',
  whatsapp: '+12125550178',
  email: 'hello@lr7salon.com',
  instagram: 'https://instagram.com/lr7unisexsalon',
  maps_query: '248 Mercer Street, New York, NY 10012',
  timezone: 'America/New_York',
  currency: 'USD',
  country_code: '1',
  hero_photo: photo('1562322140-8baeececf3df'),
  about_photo: photo('1595476108010-b4d1f102b1b1'),
  closing_photo: photo('1633681926022-84c23e8cb2d6'),
  about_heading: 'We listen first, then pick up the scissors',
  about_text:
    'Every appointment at LR7 starts with a conversation. How do you wear your hair on an ordinary Tuesday? How long do you want to spend on it? What went wrong last time? The answers shape the cut, the colour or the treatment far more than any trend does.\n\nOur stylists, colourists and skin therapists work under one roof and look after everyone, whatever your gender or hair type. We book one guest into each appointment and keep the time for you, so nobody is rushed out of the chair.\n\nIf something does not feel right when you get home, tell us. We would rather see you again and fix it than have you live with it.',
  facts: [],
  chairs: 1,
  slot_step: 30,
  min_notice: 60,
  horizon_days: 60,
  auto_confirm: true,
  owner_phone: '',
  reminder_hours: [24, 2],
};

export const hours = [
  // Sunday to Saturday: [open?, opens, closes]
  [1, 540, 1140], [0, 540, 1200], [1, 540, 1200], [1, 540, 1200], [1, 540, 1200], [1, 540, 1200], [1, 540, 1140],
];

export const categories = [
  'Haircuts and Styling', 'Hair Treatments', 'Hair Colouring', 'Skin and Facial Treatments',
  'Grooming', 'Bridal and Special Occasion', 'Hands and Nails',
];

// [category index, name, description, minutes, price in cents, photo, popular]
export const services = [
  [0, 'Precision Haircut & Finish', 'A consultation, a wash and scalp cleanse, a cut shaped to how your hair falls, and a blow-dry to finish.', 45, 6500, '1580618672591-eb180b1a973f', 1],
  [0, 'Blow-Dry & Styling', 'Washed, dried and styled the way you like it: smooth, full, waved or curled.', 45, 4500, '1560869713-7d0a29430803', 0],
  [0, "Children's Haircut", 'A patient, simple cut for guests aged twelve and under.', 30, 3500, '1527799820374-dcf8d9d4a388', 0],
  [1, 'Repair Treatment', 'A strengthening mask for hair that has been coloured, bleached or heat-styled too often.', 45, 7500, '1634449571010-02389ed0f9b0', 0],
  [1, 'Scalp Cleanse & Massage', 'A deep cleanse to lift build-up, followed by a slow scalp massage at the basin.', 30, 5000, '1595476108010-b4d1f102b1b1', 0],
  [1, 'Smoothing Treatment', 'Reduces frizz and drying time while keeping natural movement.', 150, 22000, '1554519934-e32b1629d9ee', 0],
  [2, 'Dimensional Balayage & Gloss', 'Hand-painted lightness placed where the sun would put it, sealed with a gloss for shine.', 120, 18500, '1629397685944-7073f5589754', 1],
  [2, 'Root Touch-Up', 'Fresh colour at the roots, blended into the lengths you already have.', 90, 9500, '1595475884562-073c30d45670', 0],
  [2, 'Full Colour', 'One new shade from root to tip, chosen with you against your skin tone.', 120, 14000, '1492106087820-71f1a00d2b11', 0],
  [3, 'Botanical Renewal Facial', 'A thorough cleanse, facial massage and a plant-based mask chosen for your skin that day.', 60, 11000, '1570172619644-dfd03ed5d881', 1],
  [3, 'Express Facial', 'Cleanse, exfoliate and hydrate in half an hour. Good before an evening out.', 30, 5500, '1616394584738-fc6e612e71b9', 0],
  [4, 'Grooming & Beard Sculpt', 'A scissor or clipper cut, a hot towel, and a beard shaped to your jawline.', 40, 5500, '1605497788044-5a32c7078486', 1],
  [4, 'Skin Fade', 'A close, clean fade with the top cut and styled to match.', 45, 5000, '1622286342621-4bd786c2447c', 0],
  [4, 'Hot Towel Shave', 'Warm lather, a careful wet shave and a cooling balm.', 30, 4000, '1532710093739-9470acff878f', 0],
  [5, 'Bridal Hair & Makeup', 'Hair and makeup for the day itself, planned with you beforehand.', 180, 32000, '1582095133179-bfd08e2fc6b3', 0],
  [5, 'Bridal Trial', 'Try the full look, take photographs, and change anything you are unsure of.', 90, 14000, '1526045478516-99145907023c', 0],
  [5, 'Occasion Makeup', 'Makeup for parties, portraits and ceremonies, made to last the evening.', 60, 9500, '1487412947147-5cebf100ffc2', 0],
  [6, 'Classic Manicure', 'Shaping, cuticle care, a hand massage and polish.', 45, 4000, '1610992015732-2449b76344bc', 0],
  [6, 'Gel Manicure', 'A long-wearing gel finish in the colour of your choice.', 60, 5500, '1604654894610-df63bc536371', 0],
];

export const gallery = [
  ['1600948836101-f9ffda59d250', 'Interior', 'Styling stations with round mirrors against a dark wall'],
  ['1522337360788-8b13dee7a37e', 'Hair', 'Long layered hair with loose waves'],
  ['1622286342621-4bd786c2447c', 'Grooming', 'Textured crop with a clean fade'],
  ['1582095133179-bfd08e2fc6b3', 'Bridal', 'A braided updo being pinned into place'],
  ['1519699047748-de8e457a634e', 'Hair', 'Natural curls worn full and rounded'],
  ['1633681926022-84c23e8cb2d6', 'Interior', 'A bright salon floor with plants between the chairs'],
  ['1629397685944-7073f5589754', 'Hair', 'Soft balayage curled with an iron'],
  ['1593702295094-aea22597af65', 'Grooming', 'A stylist finishing a short haircut'],
  ['1554519934-e32b1629d9ee', 'Hair', 'Cool blonde lengths, smooth through the ends'],
];

// From the reference page. Shown only in preview mode, always labelled as samples.
export const sampleReviews = [
  ['Priya Nair', 5, 'Booked my balayage online in less than a minute. The colour blend looks completely natural even months later.', 'Dimensional Balayage & Gloss'],
  ['Daniel Brooks', 5, 'Spotlessly clean studio and zero waiting around. My stylist actually listened to how I wear my hair day-to-day before picking up the scissors.', 'Grooming & Beard Sculpt'],
  ['Sofia Alvarez', 5, 'The Botanical Renewal Facial is an hour of pure calm. My skin felt noticeably brighter without any redness.', 'Botanical Renewal Facial'],
];

export const faqs = [
  ['Do I need to call to book?', 'No. Choose a service, a day and a time on the booking page and you will get a reference number straight away. You can still call or message us if you prefer.'],
  ['Can I change or cancel my appointment?', 'Yes. Open "Manage a booking", enter your reference number and mobile number, and send us a request. Your current time stays yours until we reply.'],
  ['What if I am not sure which service I need?', 'Send us a message on WhatsApp with a photo, or book a haircut and mention it in the notes. We will talk it through before we start.'],
  ['Do you see all genders and hair types?', 'Yes. LR7 is a unisex salon and our services are open to everyone.'],
  ['I have sensitive skin or an allergy. What should I do?', 'Please write it in the instructions box when you book, so we can check the products and suggest a patch test first if you need one.'],
];
