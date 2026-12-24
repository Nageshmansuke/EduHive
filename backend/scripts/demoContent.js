/**
 * Demo content. Lesson text is real teaching material, checked for accuracy, so
 * the AI summary and quiz features have something meaningful to work with.
 */
import { DEMO_EMAIL_DOMAIN, DEMO_PASSWORD } from '../utils/demoAccounts.js';

export { DEMO_PASSWORD };
const at = (name) => `${name}${DEMO_EMAIL_DOMAIN}`;

export const USERS = [
  { key: 'priya', email: at('priya.admin'), name: 'Priya Sharma', role: 'ADMIN', bio: 'Platform administrator.', institution: 'EduHive' },
  { key: 'ava', email: at('ava.chen'), name: 'Ava Chen', role: 'TEACHER', bio: 'Teaches programming and algorithms.', subject_specialty: 'Computer Science', subjects: ['Programming', 'Computer Science'] },
  { key: 'marcus', email: at('marcus.lee'), name: 'Marcus Lee', role: 'TEACHER', bio: 'Mathematics, from first principles.', subject_specialty: 'Mathematics', subjects: ['Mathematics'] },
  { key: 'neha', email: at('neha.iyer'), name: 'Neha Iyer', role: 'TEACHER', bio: 'Full-stack developer turned teacher.', subject_specialty: 'Web Development', subjects: ['Web Development', 'Computer Science', 'Design'] },
  { key: 'liam', email: at('liam.patel'), name: 'Liam Patel', role: 'STUDENT', bio: 'Second year, computer engineering.' },
  { key: 'zoe', email: at('zoe.martinez'), name: 'Zoe Martinez', role: 'STUDENT', bio: 'Likes graphs, both kinds.' },
  { key: 'noah', email: at('noah.kim'), name: 'Noah Kim', role: 'STUDENT' },
  { key: 'maya', email: at('maya.singh'), name: 'Maya Singh', role: 'STUDENT', bio: 'Building her first portfolio site.' },
  { key: 'ethan', email: at('ethan.brooks'), name: 'Ethan Brooks', role: 'STUDENT' },
  { key: 'aarav', email: at('aarav.mehta'), name: 'Aarav Mehta', role: 'STUDENT' },
  { key: 'sara', email: at('sara.khan'), name: 'Sara Khan', role: 'STUDENT' },
  { key: 'diego', email: at('diego.ramos'), name: 'Diego Ramos', role: 'STUDENT' },
  // Registered as a teacher and waiting for the admin's approval.
  { key: 'rohan', email: at('rohan.das'), name: 'Rohan Das', role: 'STUDENT', bio: 'Physics tutor for five years.', wants_to_teach: ['Science'] }
];

export const COURSES = [
  {
    key: 'python', teacher: 'ava', title: 'Introduction to Python Programming', category: 'Programming', status: 'APPROVED', createdDaysAgo: 60,
    description: 'Start from zero: variables, control flow, functions and the core data structures, with short exercises after every lesson.',
    students: ['liam', 'zoe', 'noah', 'maya', 'ethan', 'aarav'],
    lessons: [
      { type: 'MARKDOWN', title: 'Lesson 1: Variables and types', description: 'Names, values and the four basic types.', body: `# Variables and types

A variable is a name that refers to a value. Python works out the type from the value, so you do not declare it.

    age = 20            # int
    price = 99.5        # float
    name = "Asha"       # str
    is_enrolled = True  # bool

## Converting between types

input() always returns a string. Convert it before doing arithmetic.

    marks = int(input("Marks: "))
    print(marks + 5)

int("abc") raises a ValueError, because the text is not a number.

## Exercise

Ask for a temperature in Celsius and print it in Fahrenheit. The formula is F = C * 9 / 5 + 32.
Check: 100 C is 212 F, and 0 C is 32 F.
` },
      { type: 'MARKDOWN', title: 'Lesson 2: Lists and dictionaries', description: 'Choosing the right collection.', body: `# Lists and dictionaries

## Lists keep order

    scores = [72, 88, 95]
    scores.append(64)     # add at the end
    scores[0]             # 72, positions start at 0
    scores[-1]            # 64, the last item

## Dictionaries map keys to values

    stock = {"pen": 10, "book": 4}
    stock["pen"]             # 10
    stock.get("bag", 0)      # 0, a default instead of a KeyError

## Which one?

Use a list when order or position matters. Use a dictionary when you look things up by name.
Finding a key in a dictionary takes about the same time however large it is (O(1) on average).
Searching a list means checking items one by one (O(n)).

## Exercise

Count how often each word occurs in a sentence, using a dictionary.
` },
      { type: 'PDF', title: 'Functions: reference sheet', description: 'Parameters, return values and scope.', pdf: ['Python functions: reference sheet', [
        'A function groups statements under a name so they can be reused and tested.',
        '', 'Definition:  def area(width, height=1):  return width * height',
        'Call:        area(4, 3) returns 12.  area(4) returns 4, because height defaults to 1.',
        '', '1. Parameters are the names in the definition. Arguments are the values passed in the call.',
        '2. A function without a return statement returns None.',
        '3. A name assigned inside a function is local. It does not exist outside the function.',
        '4. Do not use a list as a default value. Defaults are created once, when the function is',
        '   defined, so every call would share the same list. Use None and create the list inside.',
        '', 'Practice: write is_prime(n). It should return False for n < 2, and it only needs to test',
        'divisors up to the square root of n.'
      ]] },
      { type: 'VIDEO', title: 'Lecture recording (demo clip)', description: 'A short placeholder clip for testing video playback.', video: true }
    ]
  },
  {
    key: 'dsa', teacher: 'ava', title: 'Data Structures & Algorithms', category: 'Computer Science', status: 'APPROVED', createdDaysAgo: 52,
    description: 'Arrays, linked lists, trees, graphs, sorting and searching, with the reasoning behind each time complexity.',
    students: ['liam', 'zoe', 'aarav', 'sara'],
    lessons: [
      { type: 'MARKDOWN', title: 'Lesson 1: Big-O notation', description: 'How running time grows with input size.', body: `# Big-O notation

Big-O describes how the work grows as the input size n grows. It ignores constant factors.

| Complexity | Name         | Example                          |
|------------|--------------|----------------------------------|
| O(1)       | constant     | read an array element by index   |
| O(log n)   | logarithmic  | binary search in a sorted array  |
| O(n)       | linear       | find the maximum of an array     |
| O(n log n) | linearithmic | merge sort                       |
| O(n^2)     | quadratic    | compare every pair               |

## Why binary search is O(log n)

Each step discards half of the remaining items. For 1,000,000 sorted items, about 20 steps are enough, because 2^20 is 1,048,576.

## Exercise

A loop runs n times, and inside it another loop runs n times. What is the complexity? (Answer: O(n^2).)
` },
      { type: 'MARKDOWN', title: 'Lesson 2: Binary search trees', description: 'Ordered trees and why balance matters.', body: `# Binary search trees

In a binary search tree (BST), for every node:

- every key in the left subtree is smaller than the node's key
- every key in the right subtree is larger

An in-order traversal (left, node, right) therefore visits the keys in sorted order.

## Cost

Search, insert and delete follow one path from the root, so they cost O(h), where h is the height.

- Balanced tree: h is about log2(n), so operations are O(log n).
- Inserting already sorted keys gives a chain: h = n, so operations are O(n).

Self-balancing trees (AVL, red-black) keep the height logarithmic.

## Exercise

Insert 8, 3, 10, 1, 6, 14 into an empty BST. The root is 8, its children are 3 and 10, 3 has children 1 and 6, and 10 has the right child 14.
` },
      { type: 'PDF', title: 'Sorting algorithms compared', description: 'Time, space and stability in one page.', pdf: ['Sorting algorithms compared', [
        'Bubble sort:     average O(n^2), worst O(n^2), extra space O(1), stable.',
        'Insertion sort:  average O(n^2), worst O(n^2), extra space O(1), stable. Best case O(n).',
        'Merge sort:      average O(n log n), worst O(n log n), extra space O(n), stable.',
        'Quick sort:      average O(n log n), worst O(n^2), extra space O(log n) average, not stable.',
        'Heap sort:       average O(n log n), worst O(n log n), extra space O(1), not stable.',
        '', 'Stable means that equal items keep their original order.',
        'Quick sort reaches its worst case when the pivot is always the smallest or largest item,',
        'for example when the first item is the pivot and the input is already sorted.',
        'Insertion sort is a good choice for small or nearly sorted input.'
      ]] }
    ]
  },
  {
    key: 'calculus', teacher: 'marcus', title: 'Calculus I: Limits & Derivatives', category: 'Mathematics', status: 'APPROVED', createdDaysAgo: 45,
    description: 'Limits, continuity and differentiation rules, each introduced with a picture before the formula.',
    students: ['noah', 'sara', 'diego', 'zoe'],
    lessons: [
      { type: 'MARKDOWN', title: 'Lesson 1: What is a limit?', description: 'Approaching a value without reaching it.', body: `# What is a limit?

The limit of f(x) as x approaches a is the value f(x) gets close to when x gets close to a. The function does not have to be defined at a.

## Example

f(x) = (x^2 - 1) / (x - 1) is undefined at x = 1, because the denominator is 0.
For every other x we can simplify: (x - 1)(x + 1) / (x - 1) = x + 1.
So as x approaches 1, f(x) approaches 2.

## One-sided limits

A limit exists only if the left and right limits agree. For |x| / x at 0, the left limit is -1 and the right limit is 1, so the limit does not exist.

## Exercise

Find the limit of (x^2 - 9) / (x - 3) as x approaches 3. (Answer: 6.)
` },
      { type: 'PDF', title: 'Derivative rules', description: 'The rules, with one worked example each.', pdf: ['Derivative rules', [
        'Power rule:     d/dx x^n = n x^(n-1).            Example: d/dx x^3 = 3x^2.',
        "Product rule:   (f g)' = f' g + f g'.            Example: d/dx x sin x = sin x + x cos x.",
        "Quotient rule:  (f / g)' = (f' g - f g') / g^2.  It requires g not equal to 0.",
        "Chain rule:     d/dx f(g(x)) = f'(g(x)) g'(x).   Example: d/dx sin(x^2) = 2x cos(x^2).",
        '', 'Standard derivatives:',
        'd/dx sin x = cos x.   d/dx cos x = -sin x.   d/dx e^x = e^x.   d/dx ln x = 1/x for x > 0.',
        '', 'The derivative at a point is the slope of the tangent line at that point.',
        'If s(t) is position, s\'(t) is velocity and s\'\'(t) is acceleration.'
      ]] }
    ]
  },
  {
    key: 'webdev', teacher: 'neha', title: 'Modern Web Development', category: 'Web Development', status: 'APPROVED', createdDaysAgo: 30,
    description: 'Responsive, accessible websites with HTML, CSS and JavaScript, ending with a portfolio project.',
    students: ['maya', 'liam', 'ethan', 'diego', 'aarav'],
    lessons: [
      { type: 'MARKDOWN', title: 'Lesson 1: Flexbox', description: 'Laying items out in one direction.', body: `# Flexbox

display: flex lays the children of an element out along one axis.

    .toolbar {
      display: flex;
      justify-content: space-between;  /* along the main axis  */
      align-items: center;             /* along the cross axis */
      gap: 12px;
      flex-wrap: wrap;                 /* allow several lines  */
    }

## The two axes

With the default flex-direction: row, the main axis is horizontal. With column it is vertical, and justify-content and align-items swap directions with it.

## Flexbox or Grid?

Use Flexbox for one dimension (a row or a column). Use Grid when rows and columns must line up together.

## Exercise

Center a box both horizontally and vertically inside its parent using three declarations.
` },
      { type: 'MARKDOWN', title: 'Lesson 2: How HTTP works', description: 'Requests, responses and status codes.', body: `# How HTTP works

A browser sends a request, and the server returns a response. HTTP is stateless: each request stands alone, so cookies or tokens are used to recognize a returning user.

## Common methods

- GET reads data and should not change anything
- POST creates something or triggers an action
- PUT replaces a resource
- PATCH changes part of a resource
- DELETE removes a resource

## Status code families

- 2xx success (200 OK, 201 Created)
- 3xx redirection (301 Moved Permanently, 304 Not Modified)
- 4xx problem with the request (400, 401 not signed in, 403 not allowed, 404 not found)
- 5xx problem on the server (500, 503 unavailable)

## Exercise

Open the Network tab of your browser's developer tools, reload a page, and find one 200 response and its Content-Type.
` },
      { type: 'VIDEO', title: 'Project walkthrough (demo clip)', description: 'A short placeholder clip for testing video playback.', video: true }
    ]
  },
  {
    key: 'databases', teacher: 'neha', title: 'Databases with MongoDB', category: 'Computer Science', status: 'APPROVED', createdDaysAgo: 14,
    description: 'Documents, schema design and indexes: how to model data for the questions your application asks.',
    students: ['liam', 'aarav', 'sara'],
    lessons: [
      { type: 'MARKDOWN', title: 'Lesson 1: Embed or reference?', description: 'The central question of document design.', body: `# Embed or reference?

MongoDB stores documents. Related data can be embedded inside a document or kept in another collection and referenced by id.

Embed when the data is read together and stays small, such as the options of a poll.
Reference when the related data grows without limit or is shared, such as the messages of a chat room.

A single document cannot exceed 16 MB, so an array that grows forever will eventually fail.

## Indexes

Without an index, a query reads every document (a collection scan). An index keeps the keys sorted, so the database jumps to the matches.

For a compound index, put fields in this order: Equality, Sort, Range (the ESR rule).
For find({ status: "APPROVED" }).sort({ created_at: -1 }) use the index { status: 1, created_at: -1 }.

Every index makes writes slower, so index the queries you really run.
` }
    ]
  },
  {
    key: 'uiux', teacher: 'neha', title: 'Intro to UI/UX Design', category: 'Design', status: 'PENDING', createdDaysAgo: 2, students: [],
    description: 'Wireframes, usability principles and simple user testing.',
    lessons: [
      { type: 'MARKDOWN', title: 'Lesson 1: Visibility of system status', description: 'Tell people what is going on.', body: `# Visibility of system status

An interface should always show what is happening, within a reasonable time.

- A button that starts a slow action should show progress.
- A saved form should confirm that it was saved.
- A failed message should say so and offer a retry.

## Exercise

Find one app on your phone that leaves you guessing whether something worked, and sketch a fix.
` }
    ]
  },
  {
    key: 'crypto', teacher: 'marcus', title: 'Get Rich with Statistics', category: 'Mathematics', status: 'REJECTED', createdDaysAgo: 20, students: [],
    description: 'Rejected example: shows teachers and admins what a declined submission looks like.', lessons: []
  }
];

/** What each student completed: course -> how many lessons, and how many days ago the last one was. */
export const COMPLETIONS = {
  liam: [['python', 4, 24], ['dsa', 3, 9], ['webdev', 2, 1], ['databases', 1, 0]],
  zoe: [['python', 3, 30], ['dsa', 3, 3], ['calculus', 1, 0]],
  noah: [['calculus', 2, 5], ['python', 1, 33]],
  maya: [['webdev', 3, 2], ['python', 2, 21]],
  aarav: [['python', 2, 15], ['dsa', 1, 6]],
  sara: [['dsa', 2, 4], ['calculus', 2, 1]],
  diego: [['calculus', 1, 12]],
  ethan: [['python', 1, 0]]
};
export const BONUS = [
  { student: 'liam', points: 400, daysAgo: 25, reason: 'Won the monthly coding challenge' },
  { student: 'zoe', points: 150, daysAgo: 18, reason: 'Helped classmates in the study room' }
];

export const NOTES = [
  { key: 'cheats', user: 'liam', course: 'python', is_public: true, daysAgo: 22, tags: ['python', 'cheatsheet'], title: 'Python cheatsheet',
    content: 'List comprehension: [x * 2 for x in items if x > 0]\nDictionary with default: counts.get(word, 0)\nLoop with position: for i, x in enumerate(items)\nSwap: a, b = b, a' },
  { key: 'recursion', user: 'zoe', course: 'dsa', is_public: false, daysAgo: 8, tags: ['recursion'], title: 'How I think about recursion',
    content: '1. Base case first: when is the answer immediate?\n2. Assume the function already works for a smaller input.\n3. Build the answer from that smaller result.\nIf the input does not get smaller, it never stops.', share: [['liam', 'EDIT'], ['sara', 'VIEW']] },
  { key: 'derivatives', user: 'noah', course: 'calculus', is_public: true, daysAgo: 5, tags: ['calculus', 'exam'], title: 'Derivative rules summary',
    content: 'Power: n x^(n-1)\nProduct: f\' g + f g\'\nQuotient: (f\' g - f g\') / g^2\nChain: outside derivative times inside derivative' },
  { key: 'flexbox', user: 'maya', course: 'webdev', is_public: true, daysAgo: 3, tags: ['css'], title: 'Flexbox quick reference',
    content: 'justify-content works along the main axis.\nalign-items works along the cross axis.\nflex-direction: column swaps the two.' },
  { key: 'esr', user: 'sara', course: 'databases', is_public: true, daysAgo: 1, tags: ['mongodb', 'indexes'], title: 'ESR rule for compound indexes',
    content: 'Equality fields first, then Sort fields, then Range fields.\nExample: { status: 1, created_at: -1 } for status = X sorted by newest.' },
  { key: 'plan', user: 'ava', course: 'dsa', is_public: false, daysAgo: 4, tags: ['teaching'], title: 'Next week: graph traversal',
    content: 'Start with BFS on a small map, then DFS. Ask the class which one finds the shortest path in an unweighted graph (BFS).' }
];

export const POLLS = [
  { by: 'ava', course: 'python', daysAgo: 1, question: 'Which topic should the next live session cover?', options: ['Recursion', 'File handling', 'Error handling', 'Classes'],
    votes: { liam: 0, zoe: 0, noah: 2, maya: 3 } },
  { by: 'marcus', course: 'calculus', daysAgo: 3, question: 'How confident are you with the chain rule?', options: ['Very confident', 'Mostly', 'Need more practice'],
    votes: { noah: 1, sara: 2, zoe: 1 } },
  { by: 'neha', course: 'webdev', daysAgo: 10, closed: true, question: 'What do you mostly study on?', options: ['Laptop', 'Phone', 'Tablet', 'Desktop'],
    votes: { liam: 0, maya: 1, ethan: 1, aarav: 0, diego: 1 } },
  { by: 'zoe', course: null, daysAgo: 0, question: 'Study room tonight: what time works?', options: ['6 PM', '8 PM', '9 PM'],
    votes: { liam: 1, aarav: 1 } }
];

/** The main use of EduHive: friends in different cities studying together. */
export const GROUPS = [
  {
    key: 'dsa', name: 'DSA Night Owls', subject: 'Computer Science', members: ['liam', 'zoe', 'aarav', 'sara'], daysAgo: 12,
    description: 'Two tree and graph problems every evening until the finals.',
    planned: { by: 'zoe', title: 'Graph problems: BFS and DFS', inDays: 1 },
    chat: [
      ['zoe', 'I am back home in Pune this week, so evenings online work best for me.'],
      ['liam', 'Same here from Mumbai. Shall we do trees tonight and graphs tomorrow?'],
      ['aarav', 'Yes. I put my rotation cases on the whiteboard, please check the last one.'],
      ['sara', 'The last case is right. I added the time complexities to our group note.'],
      ['zoe', 'Great. I have planned tomorrow\'s session on graphs.']
    ],
    note: { by: 'sara', title: 'Trees: what to remember', tags: ['trees', 'finals'],
      content: 'Height decides the cost: search, insert and delete are O(h).\nBalanced tree: h is about log2(n). Sorted input into a plain BST: h = n.\nIn-order gives sorted keys. Level order needs a queue.\n\nStill to practice: lowest common ancestor, checking whether a tree is a BST.' }
  },
  {
    key: 'calc', name: 'Calculus Crew', subject: 'Mathematics', members: ['noah', 'diego', 'sara'], daysAgo: 5,
    description: 'Working through derivatives, one rule at a time.', chat: [
      ['noah', 'Can someone explain the chain rule with an example tonight?'],
      ['diego', 'Sure. Let us start a call at 8 and use the whiteboard.']
    ]
  }
];

export const LECTURE_CHAT = [
  ['ava', 'Welcome everyone. We start with a quick recap of binary search trees.'],
  ['liam', 'Could we go over why a sorted input makes the tree slow?'],
  ['zoe', 'Same question here.'],
  ['ava', 'Good one. Each new key is larger than the last, so it always goes right and the tree becomes a chain.'],
  ['sara', 'So the height is n instead of log n?'],
  ['ava', 'Exactly. That is why AVL and red-black trees rebalance after inserts.'],
  ['liam', 'Makes sense now, thank you!']
];

export const AI_CHAT = [
  ['user', 'Can you explain what a Python list comprehension is?'],
  ['assistant', 'A list comprehension builds a list in one expression.\n\n[x * 2 for x in range(5)] gives [0, 2, 4, 6, 8].\n\nIt does the same as a for loop that appends x * 2 to an empty list.'],
  ['user', 'Can I add a condition?'],
  ['assistant', 'Yes, put an if at the end. [x for x in range(10) if x % 2 == 0] keeps only the even numbers: [0, 2, 4, 6, 8].']
];
