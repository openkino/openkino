import type { Messages } from '@lingui/core';

// Step messages select on `state`: running (in progress), done (finished), other (the bare action, for failed rows and permission cards).
export const agentActivityMessages = {
  'agentActivity.errorHide': ['Hide details'],
  'agentActivity.invalidInput.empty': ['The input is invalid. The request did not run and was not charged.'],
  'agentActivity.invalidInput.summary': [
    'Invalid input: ',
    ['issues'],
    '. The request did not run and was not charged.',
  ],
  'agentActivity.invalidInput.whole': ['(entire request)'],
  'agentActivity.invalidInput.field': [['field'], ': ', ['problem']],
  'agentActivity.invalidInput.more': [['count'], ' more'],
  'agentActivity.invalidInput.missing': ['Required field is missing'],
  'agentActivity.invalidInput.type': ['Expected type ', ['type']],
  'agentActivity.invalidInput.keys': ['Remove unrecognized fields: ', ['keys']],
  'agentActivity.invalidInput.minimum': ['Minimum ', ['kind'], ': ', ['limit']],
  'agentActivity.invalidInput.maximum': ['Maximum ', ['kind'], ': ', ['limit']],
  'agentActivity.invalidInput.count': ['count'],
  'agentActivity.invalidInput.length': ['length'],
  'agentActivity.invalidInput.value': ['value'],
  'agentActivity.invalidInput.choices': ['Expected one of ', ['values']],
  'agentActivity.invalidInput.union': ['These fields do not match any valid combination for this action'],
  'agentActivity.invalidInput.pattern': ['Expected a value matching ', ['pattern']],
  'agentActivity.invalidInput.format': ['Expected format: ', ['format']],
  'agentActivity.invalidInput.unknown': ['Invalid input'],
  'agentActivity.errorShow': ['Show details'],
  'agentActivity.failed': ['Failed'],
  'agentActivity.failures': [['count', 'plural', { one: ['#', ' failure'], other: ['#', ' failures'] }]],
  'agentActivity.parallelTasks': ['Parallel tasks · ', ['count']],
  'agentActivity.subagentReport': ['Subagent report'],
  'agentActivity.image': ['Image viewed by the tool'],
  'agentActivity.step.agent.runCommand': [
    ['state', 'select', { running: ['Running a command'], done: ['Ran a command'], other: ['Run a command'] }],
  ],
  'agentActivity.step.agent.readFile': [
    ['state', 'select', { running: ['Reading a file'], done: ['Read a file'], other: ['Read a file'] }],
  ],
  'agentActivity.step.agent.viewMedia': [
    [
      'state',
      'select',
      { running: ['Viewing a media file'], done: ['Viewed a media file'], other: ['View a media file'] },
    ],
  ],
  'agentActivity.step.agent.editFile': [
    ['state', 'select', { running: ['Editing a file'], done: ['Edited a file'], other: ['Edit a file'] }],
  ],
  'agentActivity.step.agent.writeFile': [
    ['state', 'select', { running: ['Writing a file'], done: ['Wrote a file'], other: ['Write a file'] }],
  ],
  'agentActivity.step.agent.searchFiles': [
    ['state', 'select', { running: ['Searching files'], done: ['Searched files'], other: ['Search files'] }],
  ],
  'agentActivity.step.agent.searchWeb': [
    ['state', 'select', { running: ['Searching the web'], done: ['Searched the web'], other: ['Search the web'] }],
  ],
  'agentActivity.step.agent.fetchPage': [
    [
      'state',
      'select',
      { running: ['Fetching a web page'], done: ['Fetched a web page'], other: ['Fetch a web page'] },
    ],
  ],
  'agentActivity.step.agent.loadSkill': [
    ['state', 'select', { running: ['Loading a skill'], done: ['Loaded a skill'], other: ['Load a skill'] }],
  ],
  'agentActivity.step.agent.manageSkills': [
    ['state', 'select', { running: ['Managing skills'], done: ['Managed skills'], other: ['Manage skills'] }],
  ],
  'agentActivity.step.agent.findTools': [
    [
      'state',
      'select',
      { running: ['Finding the right tools'], done: ['Found the right tools'], other: ['Find tools'] },
    ],
  ],
  'agentActivity.step.agent.delegate': [
    [
      'state',
      'select',
      {
        running: ['Handing work to a subagent'],
        done: ['Handed work to a subagent'],
        other: ['Hand work to a subagent'],
      },
    ],
  ],
  'agentActivity.step.agent.checkBackground': [
    [
      'state',
      'select',
      {
        running: ['Checking a background task'],
        done: ['Checked a background task'],
        other: ['Check a background task'],
      },
    ],
  ],
  'agentActivity.step.agent.stopBackground': [
    [
      'state',
      'select',
      {
        running: ['Stopping a background task'],
        done: ['Stopped a background task'],
        other: ['Stop a background task'],
      },
    ],
  ],
  'agentActivity.step.agent.askUser': [
    [
      'state',
      'select',
      { running: ['Asking for your input'], done: ['Got your input'], other: ['Ask for your input'] },
    ],
  ],
  'agentActivity.step.agent.updateTodos': [
    [
      'state',
      'select',
      { running: ['Updating the to-do list'], done: ['Updated the to-do list'], other: ['Update the to-do list'] },
    ],
  ],
  'agentActivity.step.project.connect': [
    [
      'state',
      'select',
      { running: ['Connecting to the project'], done: ['Connected to the project'], other: ['Connect to the project'] },
    ],
  ],
  'agentActivity.step.project.list': [
    [
      'state',
      'select',
      { running: ['Looking up projects'], done: ['Looked up projects'], other: ['Look up projects'] },
    ],
  ],
  'agentActivity.step.project.create': [
    ['state', 'select', { running: ['Creating a project'], done: ['Created a project'], other: ['Create a project'] }],
  ],
  'agentActivity.step.project.release': [
    [
      'state',
      'select',
      {
        running: ['Disconnecting from the project'],
        done: ['Disconnected from the project'],
        other: ['Disconnect from the project'],
      },
    ],
  ],
  'agentActivity.step.project.openView': [
    [
      'state',
      'select',
      {
        running: ['Opening OpenKino beside the chat'],
        done: ['Opened OpenKino beside the chat'],
        other: ['Open OpenKino beside the chat'],
      },
    ],
  ],
  'agentActivity.step.project.confirm': [
    [
      'state',
      'select',
      {
        running: ['Passing on your confirmation'],
        done: ['Passed on your confirmation'],
        other: ['Pass on your confirmation'],
      },
    ],
  ],
  'agentActivity.step.project.readLanguage': [
    [
      'state',
      'select',
      { running: ['Checking the app language'], done: ['Checked the app language'], other: ['Check the app language'] },
    ],
  ],
  'agentActivity.step.project.setLanguage': [
    [
      'state',
      'select',
      {
        running: ['Switching the app language'],
        done: ['Switched the app language'],
        other: ['Switch the app language'],
      },
    ],
  ],
  'agentActivity.step.project.renameCanvas': [
    [
      'state',
      'select',
      { running: ['Renaming the canvas'], done: ['Renamed the canvas'], other: ['Rename the canvas'] },
    ],
  ],
  'agentActivity.step.chat.read': [
    [
      'state',
      'select',
      {
        running: ['Reading another Agent chat'],
        done: ['Read another Agent chat'],
        other: ['Read another Agent chat'],
      },
    ],
  ],
  'agentActivity.step.chat.send': [
    [
      'state',
      'select',
      {
        running: ['Messaging another Agent chat'],
        done: ['Messaged another Agent chat'],
        other: ['Message another Agent chat'],
      },
    ],
  ],
  'agentActivity.step.chat.wait': [
    [
      'state',
      'select',
      {
        running: ['Waiting on another Agent chat'],
        done: ['Waited on another Agent chat'],
        other: ['Wait on another Agent chat'],
      },
    ],
  ],
  'agentActivity.step.chat.stop': [
    [
      'state',
      'select',
      {
        running: ['Stopping another Agent chat'],
        done: ['Stopped another Agent chat'],
        other: ['Stop another Agent chat'],
      },
    ],
  ],
  'agentActivity.step.chat.approvals': [
    [
      'state',
      'select',
      {
        running: ['Reading pending approval cards'],
        done: ['Read pending approval cards'],
        other: ['Read pending approval cards'],
      },
    ],
  ],
  'agentActivity.step.chat.respondApproval': [
    [
      'state',
      'select',
      {
        running: ['Answering an approval card'],
        done: ['Answered an approval card'],
        other: ['Answer an approval card'],
      },
    ],
  ],
  'agentActivity.step.canvas.overview': [
    ['state', 'select', { running: ['Reading the canvas'], done: ['Read the canvas'], other: ['Read the canvas'] }],
  ],
  'agentActivity.step.canvas.search': [
    [
      'state',
      'select',
      { running: ['Searching the canvas'], done: ['Searched the canvas'], other: ['Search the canvas'] },
    ],
  ],
  'agentActivity.step.canvas.readNodes': [
    [
      'state',
      'select',
      { running: ['Reading node details'], done: ['Read node details'], other: ['Read node details'] },
    ],
  ],
  'agentActivity.step.canvas.view': [
    [
      'state',
      'select',
      { running: ['Moving the canvas view'], done: ['Moved the canvas view'], other: ['Move the canvas view'] },
    ],
  ],
  'agentActivity.step.canvas.createNode': [
    ['state', 'select', { running: ['Adding a node'], done: ['Added a node'], other: ['Add a node'] }],
  ],
  'agentActivity.step.canvas.updateNode': [
    ['state', 'select', { running: ['Updating a node'], done: ['Updated a node'], other: ['Update a node'] }],
  ],
  'agentActivity.step.canvas.batchEdit': [
    [
      'state',
      'select',
      { running: ['Updating several nodes'], done: ['Updated several nodes'], other: ['Update several nodes'] },
    ],
  ],
  'agentActivity.step.canvas.arrange': [
    [
      'state',
      'select',
      { running: ['Arranging the canvas'], done: ['Arranged the canvas'], other: ['Arrange the canvas'] },
    ],
  ],
  'agentActivity.step.canvas.references': [
    [
      'state',
      'select',
      { running: ['Connecting references'], done: ['Connected references'], other: ['Connect references'] },
    ],
  ],
  'agentActivity.step.canvas.adoptVersion': [
    [
      'state',
      'select',
      { running: ['Switching media versions'], done: ['Switched media versions'], other: ['Switch media versions'] },
    ],
  ],
  'agentActivity.step.canvas.plan': [
    [
      'state',
      'select',
      {
        running: ['Working on the production plan'],
        done: ['Updated the production plan'],
        other: ['Work on the production plan'],
      },
    ],
  ],
  'agentActivity.step.canvas.review': [
    ['state', 'select', { running: ['Recording a review'], done: ['Recorded a review'], other: ['Record a review'] }],
  ],
  'agentActivity.step.history.read': [
    [
      'state',
      'select',
      { running: ['Checking the undo history'], done: ['Checked the undo history'], other: ['Check the undo history'] },
    ],
  ],
  'agentActivity.step.history.undo': [
    ['state', 'select', { running: ['Undoing a change'], done: ['Undid a change'], other: ['Undo a change'] }],
  ],
  'agentActivity.step.history.redo': [
    ['state', 'select', { running: ['Redoing a change'], done: ['Redid a change'], other: ['Redo a change'] }],
  ],
  'agentActivity.step.media.import': [
    ['state', 'select', { running: ['Importing files'], done: ['Imported files'], other: ['Import files'] }],
  ],
  'agentActivity.step.media.addToEdit': [
    [
      'state',
      'select',
      {
        running: ['Adding canvas media to the edit'],
        done: ['Added canvas media to the edit'],
        other: ['Add canvas media to the edit'],
      },
    ],
  ],
  'agentActivity.step.media.download': [
    [
      'state',
      'select',
      { running: ['Downloading from a link'], done: ['Downloaded from a link'], other: ['Download from a link'] },
    ],
  ],
  'agentActivity.step.media.stage': [
    [
      'state',
      'select',
      { running: ['Preparing local copies'], done: ['Prepared local copies'], other: ['Prepare local copies'] },
    ],
  ],
  'agentActivity.step.media.inspect': [
    ['state', 'select', { running: ['Inspecting media'], done: ['Inspected media'], other: ['Inspect media'] }],
  ],
  'agentActivity.step.media.skimVideo': [
    ['state', 'select', { running: ['Skimming a video'], done: ['Skimmed a video'], other: ['Skim a video'] }],
  ],
  'agentActivity.step.media.studyVideo': [
    [
      'state',
      'select',
      {
        running: ['Looking closely at a video'],
        done: ['Looked closely at a video'],
        other: ['Look closely at a video'],
      },
    ],
  ],
  'agentActivity.step.media.process': [
    ['state', 'select', { running: ['Processing media'], done: ['Processed media'], other: ['Process media'] }],
  ],
  'agentActivity.step.media.runSteps': [
    ['state', 'select', { running: ['Running media steps'], done: ['Ran media steps'], other: ['Run media steps'] }],
  ],
  'agentActivity.step.media.transcribe': [
    [
      'state',
      'select',
      { running: ['Transcribing speech'], done: ['Transcribed speech'], other: ['Transcribe speech'] },
    ],
  ],
  'agentActivity.step.media.captureWebpage': [
    [
      'state',
      'select',
      { running: ['Capturing a web page'], done: ['Captured a web page'], other: ['Capture a web page'] },
    ],
  ],
  'agentActivity.step.media.renderWebpage': [
    [
      'state',
      'select',
      {
        running: ['Rendering a web page to video'],
        done: ['Rendered a web page to video'],
        other: ['Render a web page to video'],
      },
    ],
  ],
  'agentActivity.step.media.shareWebpage': [
    ['state', 'select', { running: ['Sharing a web page'], done: ['Shared a web page'], other: ['Share a web page'] }],
  ],
  'agentActivity.step.connector.list': [
    [
      'state',
      'select',
      { running: ['Checking connectors'], done: ['Checked connectors'], other: ['Check connectors'] },
    ],
  ],
  'agentActivity.step.connector.manage': [
    [
      'state',
      'select',
      { running: ['Updating a connector'], done: ['Updated a connector'], other: ['Update a connector'] },
    ],
  ],
  'agentActivity.step.connector.driveList': [
    [
      'state',
      'select',
      {
        running: ['Listing Google Drive files'],
        done: ['Listed Google Drive files'],
        other: ['List Google Drive files'],
      },
    ],
  ],
  'agentActivity.step.connector.driveImport': [
    [
      'state',
      'select',
      {
        running: ['Importing from Google Drive'],
        done: ['Imported from Google Drive'],
        other: ['Import from Google Drive'],
      },
    ],
  ],
  'agentActivity.step.connector.driveUpload': [
    [
      'state',
      'select',
      { running: ['Uploading to Google Drive'], done: ['Uploaded to Google Drive'], other: ['Upload to Google Drive'] },
    ],
  ],
  'agentActivity.step.media.browser': [
    ['state', 'select', { running: ['Using the browser'], done: ['Used the browser'], other: ['Use the browser'] }],
  ],
  'agentActivity.step.media.fonts': [
    ['state', 'select', { running: ['Preparing fonts'], done: ['Prepared fonts'], other: ['Prepare fonts'] }],
  ],
  'agentActivity.step.media.multicam': [
    [
      'state',
      'select',
      { running: ['Syncing camera angles'], done: ['Synced camera angles'], other: ['Sync camera angles'] },
    ],
  ],
  'agentActivity.step.generate.media': [
    [
      'state',
      'select',
      { running: ['Starting a generation'], done: ['Started a generation'], other: ['Start a generation'] },
    ],
  ],
  'agentActivity.step.generate.image': [
    [
      'state',
      'select',
      { running: ['Starting image generation'], done: ['Started image generation'], other: ['Start image generation'] },
    ],
  ],
  'agentActivity.step.generate.video': [
    [
      'state',
      'select',
      { running: ['Starting video generation'], done: ['Started video generation'], other: ['Start video generation'] },
    ],
  ],
  'agentActivity.step.generate.audio': [
    [
      'state',
      'select',
      { running: ['Starting audio generation'], done: ['Started audio generation'], other: ['Start audio generation'] },
    ],
  ],
  'agentActivity.step.generate.text': [
    [
      'state',
      'select',
      { running: ['Writing text with a model'], done: ['Wrote text with a model'], other: ['Write text with a model'] },
    ],
  ],
  'agentActivity.step.generate.previewPrompt': [
    [
      'state',
      'select',
      {
        running: ['Previewing the final prompt'],
        done: ['Previewed the final prompt'],
        other: ['Preview the final prompt'],
      },
    ],
  ],
  'agentActivity.step.generate.platform': [
    [
      'state',
      'select',
      {
        running: ['Checking platform models and credits'],
        done: ['Checked platform models and credits'],
        other: ['Check platform models and credits'],
      },
    ],
  ],
  'agentActivity.step.generate.voice': [
    [
      'state',
      'select',
      { running: ['Starting voice generation'], done: ['Started voice generation'], other: ['Start voice generation'] },
    ],
  ],
  'agentActivity.step.generate.customVoice': [
    [
      'state',
      'select',
      { running: ['Managing custom voices'], done: ['Managed custom voices'], other: ['Manage custom voices'] },
    ],
  ],
  'agentActivity.step.generate.avatar': [
    [
      'state',
      'select',
      {
        running: ['Starting a presenter video'],
        done: ['Started a presenter video'],
        other: ['Start a presenter video'],
      },
    ],
  ],
  'agentActivity.step.generate.lipsync': [
    ['state', 'select', { running: ['Starting lip sync'], done: ['Started lip sync'], other: ['Start lip sync'] }],
  ],
  'agentActivity.step.generate.translate': [
    [
      'state',
      'select',
      {
        running: ['Starting video translation'],
        done: ['Started video translation'],
        other: ['Start video translation'],
      },
    ],
  ],
  'agentActivity.step.task.check': [
    ['state', 'select', { running: ['Checking progress'], done: ['Checked progress'], other: ['Check progress'] }],
  ],
  'agentActivity.step.task.wait': [
    [
      'state',
      'select',
      { running: ['Waiting for a task to finish'], done: ['Waited for a task'], other: ['Wait for a task'] },
    ],
  ],
  'agentActivity.step.task.cancel': [
    ['state', 'select', { running: ['Cancelling a task'], done: ['Cancelled a task'], other: ['Cancel a task'] }],
  ],
  'agentActivity.step.editor.create': [
    ['state', 'select', { running: ['Creating an edit'], done: ['Created an edit'], other: ['Create an edit'] }],
  ],
  'agentActivity.step.editor.list': [
    ['state', 'select', { running: ['Listing edits'], done: ['Listed edits'], other: ['List edits'] }],
  ],
  'agentActivity.step.editor.open': [
    ['state', 'select', { running: ['Opening the editor'], done: ['Opened the editor'], other: ['Open the editor'] }],
  ],
  'agentActivity.step.editor.read': [
    ['state', 'select', { running: ['Reading the edit'], done: ['Read the edit'], other: ['Read the edit'] }],
  ],
  'agentActivity.step.editor.library': [
    [
      'state',
      'select',
      {
        running: ['Browsing the effects library'],
        done: ['Browsed the effects library'],
        other: ['Browse the effects library'],
      },
    ],
  ],
  'agentActivity.step.editor.preview': [
    [
      'state',
      'select',
      { running: ['Previewing the timeline'], done: ['Previewed the timeline'], other: ['Preview the timeline'] },
    ],
  ],
  'agentActivity.step.editor.check': [
    [
      'state',
      'select',
      {
        running: ['Checking the edit before export'],
        done: ['Checked the edit before export'],
        other: ['Check the edit before export'],
      },
    ],
  ],
  'agentActivity.step.editor.analyze': [
    ['state', 'select', { running: ['Analyzing footage'], done: ['Analyzed footage'], other: ['Analyze footage'] }],
  ],
  'agentActivity.step.editor.split': [
    ['state', 'select', { running: ['Splitting clips'], done: ['Split clips'], other: ['Split clips'] }],
  ],
  'agentActivity.step.editor.tracks': [
    ['state', 'select', { running: ['Editing tracks'], done: ['Edited tracks'], other: ['Edit tracks'] }],
  ],
  'agentActivity.step.editor.organize': [
    [
      'state',
      'select',
      {
        running: ['Updating the edit project'],
        done: ['Updated the edit project'],
        other: ['Update the edit project'],
      },
    ],
  ],
  'agentActivity.step.editor.script': [
    [
      'state',
      'select',
      { running: ['Editing the spoken script'], done: ['Edited the spoken script'], other: ['Edit the spoken script'] },
    ],
  ],
  'agentActivity.step.editor.captions': [
    ['state', 'select', { running: ['Editing captions'], done: ['Edited captions'], other: ['Edit captions'] }],
  ],
  'agentActivity.step.editor.audio': [
    ['state', 'select', { running: ['Cleaning up audio'], done: ['Cleaned up audio'], other: ['Clean up audio'] }],
  ],
  'agentActivity.step.editor.clipEffect': [
    [
      'state',
      'select',
      { running: ['Applying a clip effect'], done: ['Applied a clip effect'], other: ['Apply a clip effect'] },
    ],
  ],
  'agentActivity.step.editor.recreation': [
    [
      'state',
      'select',
      { running: ['Building a recreation'], done: ['Built a recreation'], other: ['Build a recreation'] },
    ],
  ],
  'agentActivity.step.editor.pullFile': [
    [
      'state',
      'select',
      {
        running: ['Copying out an original file'],
        done: ['Copied out an original file'],
        other: ['Copy out an original file'],
      },
    ],
  ],
  'agentActivity.step.editor.export': [
    [
      'state',
      'select',
      { running: ['Exporting the video'], done: ['Exported the video'], other: ['Export the video'] },
    ],
  ],
  'agentActivity.step.editor.timeline': [
    [
      'state',
      'select',
      {
        running: ['Editing the timeline'],
        done: [
          'Made ',
          ['count', 'plural', { one: [['count'], ' timeline change'], other: [['count'], ' timeline changes'] }],
        ],
        other: ['Edit the timeline'],
      },
    ],
  ],
  'agentActivity.step.unknown': [
    ['state', 'select', { running: ['Running ', ['name']], done: ['Ran ', ['name']], other: [['name']] }],
  ],
  'agentActivity.summary.separator': [' · '],
  'agentActivity.summary.repeat': [['label'], ' ×', ['count']],
  'agentActivity.summary.more': ['+', ['count'], ' more'],
  'agentActivity.summary.none': ['No step finished'],
} satisfies Messages;

export type AgentActivityMessageId = keyof typeof agentActivityMessages;
