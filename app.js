/* <.>
Copyright (C) <2023>  <Curran Robertson> 

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program.  If not, see <https://www.gnu.org/licenses/>. */
// Importing the required modules
import * as fs from 'fs';
import express from 'express';
process.env.GOOGLE_APPLICATION_CREDENTIALS = ''; // add to gitignore
import {Storage} from '@google-cloud/storage';
import path from 'path';
import multer from 'multer';
import cors from 'cors';
import bodyParser from 'body-parser';
import nodemailer from 'nodemailer';
import os from 'node:os';
import crypto from 'node:crypto';

const router = express();
const port = 3001;
const storage = new Storage();
let bucketName = null;
const file = 'drawing.html';
const documentsFilePath = path.join(os.homedir(), 'Documents');
const __dirname = path.resolve();
const homeDir = os.homedir();
const desktopDir = `${homeDir}/Desktop`;
console.log(desktopDir);

router.use(cors({
  origin: '*'
}));

router.use(bodyParser.json());

const upload = multer({ storage: multer.memoryStorage() });

router.listen(port, function(error){
  if (error) {
    console.log('Error', error)
  } else {
      console.log('Server is listening on port ' + port)
    }
});

router.post('/createbucket', async (req, res) => {
  var bucketName = req.body.bucketName;
  console.log('Recieved bucket name: ', bucketName);
  const location = 'us-central1';
  const storageClass = 'COLDLINE';
  try {
    const [bucket] = await storage.createBucket(bucketName, {
      location,
      [storageClass]: true,
    });
    console.log(`Bucket ${bucketName} created successfully.`);
    const versioning = await storage.bucket(bucketName).setMetadata({versioning: {enabled: true}});
    console.log(`Versioning is enabled for bucket ${bucketName}`);
    res.status(200).send(`Project ${bucketName} created with versioning enabled`);
  } catch (error) {
    console.error('Error creating bucket:', error);
    res.status(500).send('Error creating project: ' + error.message);
  }
});

router.post('/setworkingbucket', async (req, res) => {
  try {
    bucketName = req.body.bucketName;
    console.log('Recieved bucket name: ', bucketName);
    const bucket = storage.bucket(bucketName);
    console.log('Bucket set successfully.');
    res.status(200).send(`Working project set to ${bucketName}`);
  } catch (error) {
    console.error('Error setting bucket:', error);
    res.status(500).send('Error setting project: ' + error.message);
  }
});

router.post('/adduser', async (req, res) => {
  try {
    const userEmail = req.body.userEmail;
    console.log('Received user email: ', userEmail);
    const bucket = storage.bucket(bucketName);
    console.log('Bucket Name: ', bucketName);

    const [policy] = await bucket.iam.getPolicy({ requestedPolicyVersion: 3 });
    console.log('Current IAM Policy: ', policy)


    const updatedBindings = [
      ...policy.bindings,
      {
        role: 'roles/storage.objectAdmin', 
        members: [`user:${userEmail}`] 
      }
    ];

    const updatedIamPolicy = {
      bindings: updatedBindings
    };

    await bucket.iam.setPolicy(updatedIamPolicy);

    console.log(`User ${userEmail} added to bucket ${bucketName} with objectAdmin role.`);

    // // Send an email to the user
    // const transporter = nodemailer.createTransport({
    //   host: 'smtp.tempmail.com',
    //   port: 465,
    //   secure: false,
    //   requireTLS: true,
    //   ignoreTLS: false
    // });

    // const mailOptions = {
    //   from: 'pogeter335@cwtaa.com',
    //   to: userEmail,
    //   subject: 'You have been added to a Google Cloud Storage bucket',
    //   text: `You have been added to the Google Cloud Storage bucket ${bucketName} with objectAdmin role.`
    // };

    // transporter.sendMail(mailOptions, function(error, info){ 
    //   if (error) {
    //     console.log(error);
    //   } else {
    //     console.log('Email sent: ' + info.response);
    //   }
    // });


    res.status(200).send(`Added ${userEmail} to ${bucketName}`);
  } catch (error) {
    console.error('Error adding user to bucket:', error);
    res.status(500).send('Error adding user: ' + error.message);
  }
});

router.post('/createFolder', async (req, res) => {
  try {
    console.log("Recieved bucket name: " + bucketName);
    const folderName = req.body.folderName;
    console.log("Recieved folder name: ", folderName);  

    const bucket = storage.bucket(bucketName);
    const emptyFilePath = folderName + '/';
    const file = bucket.file(emptyFilePath);
    
    await file.save('');

    res.status(200).send('Folder created successfully');
    console.log('Folder created successfully');
  } catch (error) {
    console.error(error);
    res.status(500).send('Error creating folder');
    console.log('Error creating folder');
  }
});

// ---- sync state --------------------------------------------------------------------------------
// Each workspace folder keeps .cadvc-sync.json: for every file, the cloud generation it was last
// synced to and the MD5 of the local copy at that moment. A file has "changed locally" when its MD5
// differs from the recorded one, and "changed in the cloud" when the live generation differs.
const SYNC_MANIFEST = '.cadvc-sync.json';
const workspaceDir = (folderName) => path.join(documentsFilePath, 'CAD-VC', bucketName, folderName);
const readManifest = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, SYNC_MANIFEST), 'utf8')); } catch { return {}; } };
const writeManifest = (dir, m) => fs.writeFileSync(path.join(dir, SYNC_MANIFEST), JSON.stringify(m, null, 1));
const md5Of = (buf) => crypto.createHash('md5').update(buf).digest('base64');
const md5File = (p) => md5Of(fs.readFileSync(p));
const conflictCopyName = (name, generation) => {
  const ext = path.extname(name);
  return `${path.basename(name, ext)}.cloud-g${generation}${ext}`;
};
const isPreconditionFailure = (error) => error && (error.code === 412 || /precondition/i.test(error.message || ''));

router.post('/folderSync', async (req, res) => {
  try {
    const folderName = req.body.folderName;
    console.log(`Syncing ${bucketName}/${folderName}`);
    const bucket = storage.bucket(bucketName);
    const filePath = folderName + '/';
    const localFolderPath = workspaceDir(folderName);
    fs.mkdirSync(localFolderPath, { recursive: true });
    const manifest = readManifest(localFolderPath);
    const result = { downloaded: [], uploaded: [], unchanged: [], conflicts: [], errors: [] };

    const [cloudFiles] = await bucket.getFiles({ prefix: filePath });

    for (const cloudFile of cloudFiles) {
      if (cloudFile.name === filePath) continue; // folder marker object, not a CAD file
      const name = path.basename(cloudFile.name);
      const localFilePath = path.join(localFolderPath, name);
      const cloudGen = String(cloudFile.metadata.generation);
      const base = manifest[name];

      const conflict = async (reason) => {
        const copy = conflictCopyName(name, cloudGen);
        await cloudFile.download({ destination: path.join(localFolderPath, copy) });
        manifest[name] = { ...(base || {}), conflictGeneration: cloudGen };
        result.conflicts.push({ file: name, cloudGeneration: cloudGen, cloudCopy: copy, reason });
        console.log(`CONFLICT ${name}: ${reason}. Cloud version saved as ${copy}; local file left untouched.`);
      };

      try {
        if (!fs.existsSync(localFilePath)) {
          await cloudFile.download({ destination: localFilePath });
          manifest[name] = { generation: cloudGen, md5: md5File(localFilePath) };
          result.downloaded.push(name);
          continue;
        }
        const localMd5 = md5File(localFilePath);
        if (localMd5 === cloudFile.metadata.md5Hash) {          // identical content: just record it
          manifest[name] = { generation: cloudGen, md5: localMd5 };
          result.unchanged.push(name);
          continue;
        }
        // A conflict is resolved by merging into the local file and deleting the .cloud-g copy;
        // the local file then counts as based on the generation that was in conflict.
        let baseGen = base && base.generation;
        if (base && base.conflictGeneration) {
          if (fs.existsSync(path.join(localFolderPath, conflictCopyName(name, base.conflictGeneration)))) {
            result.conflicts.push({ file: name, cloudGeneration: cloudGen, cloudCopy: conflictCopyName(name, base.conflictGeneration),
              reason: 'unresolved: merge into the local file, then delete the .cloud copy and sync again' });
            continue;
          }
          baseGen = base.conflictGeneration;
        }
        if (!baseGen) { await conflict('local file was never synced and differs from the cloud'); continue; }

        const localChanged = !base || base.conflictGeneration || localMd5 !== base.md5;
        const cloudChanged = cloudGen !== baseGen;

        if (cloudChanged && !localChanged) {
          await cloudFile.download({ destination: localFilePath });
          manifest[name] = { generation: cloudGen, md5: md5File(localFilePath) };
          result.downloaded.push(name);
        } else if (localChanged && !cloudChanged) {
          const data = fs.readFileSync(localFilePath);
          try {
            // only succeeds if nobody else has written a newer generation since our base
            await cloudFile.save(data, { resumable: false, preconditionOpts: { ifGenerationMatch: baseGen } });
          } catch (error) {
            if (isPreconditionFailure(error)) { await conflict('cloud changed while uploading'); continue; }
            throw error;
          }
          manifest[name] = { generation: String(cloudFile.metadata.generation), md5: md5Of(data) };
          result.uploaded.push(name);
        } else {
          await conflict('changed both locally and in the cloud since last sync');
        }
      } catch (error) {
        console.error(`Error processing file ${name}:`, error);
        result.errors.push({ file: name, error: error.message });
      }
    }
    writeManifest(localFolderPath, manifest);

    const status = result.errors.length ? 500 : result.conflicts.length ? 409 : 200;
    const message = status === 200 ? 'Folder synced successfully'
      : status === 409 ? `Sync conflict on ${result.conflicts.map((c) => c.file).join(', ')}. Your local files were kept; the cloud versions were saved next to them as .cloud-g<generation> copies.`
      : 'Some files failed to sync';
    console.log(message, JSON.stringify(result));
    res.status(status).json({ message, ...result });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Error syncing folder: ' + error.message });
  }
});

router.post('/upload', upload.single('file'), async (req, res) => {
  try {
    const filename = req.file.originalname;
    const folderName = req.body.folderName;
    console.log(`Upload ${bucketName}/${folderName}/${filename}`);

    const bucket = storage.bucket(bucketName);
    const file = bucket.file(folderName + '/' + filename);
    const localFolderPath = workspaceDir(folderName);
    const manifest = readManifest(localFolderPath);

    // Refuse to upload over a cloud version this user has never synced (someone else's newer work).
    let ifGenerationMatch = 0; // 0 = object must not exist yet
    const [exists] = await file.exists();
    if (exists) {
      const [meta] = await file.getMetadata();
      const live = String(meta.generation);
      const base = manifest[filename] && manifest[filename].generation;
      if (base !== live) {
        return res.status(409).send(`Conflict: ${folderName}/${filename} has a version (generation ${live}) you have not synced. Sync the folder, merge your changes, then upload again.`);
      }
      ifGenerationMatch = live;
    }
    await file.save(req.file.buffer, { resumable: false, preconditionOpts: { ifGenerationMatch } });

    // If the uploaded bytes are the workspace copy, record the new generation as its base.
    const localFilePath = path.join(localFolderPath, filename);
    if (fs.existsSync(localFilePath) && md5File(localFilePath) === md5Of(req.file.buffer)) {
      manifest[filename] = { generation: String(file.metadata.generation), md5: md5Of(req.file.buffer) };
      writeManifest(localFolderPath, manifest);
    }
    res.status(200).send('File uploaded successfully');
    console.log('File uploaded successfully');
  } catch (error) {
    console.error(error);
    const status = (error.code === 403 || isPreconditionFailure(error)) ? 409 : 500;
    res.status(status).send('Error uploading file: ' + error.message);
  }
});

router.post('/downloadpreviousversion', upload.single('file'), async (req, res) => {
  try {
    const fileName = req.file.originalname;
    console.log("Recieved file name: ", fileName);
    const version = req.body.version;
    console.log("Recieved version: ", version);
    const folderName = req.body.folderName;

    const bucket = storage.bucket(bucketName);
    const filePath = folderName + '/';

    const filen = bucket.file(filePath + fileName);

    async function listGenerations(bucket, filePath, fileName, version) {
      const [files] = await bucket.getFiles({ prefix: filePath + fileName, versions: true });
      console.log('Files:');
      files.forEach(file => {
        console.log(file.name, file.generation);
      });
      const generationNumbers = files
        .filter((file) => file.name === filePath + fileName)
        .map((file) => file.metadata.generation)
        .sort((a, b) => (BigInt(b) > BigInt(a) ? 1 : -1)); // newest first
      
      return generationNumbers;
    }
    
    const generationNumbers = await listGenerations(bucket, filePath, fileName);
    console.log('Generation Numbers: ', generationNumbers);

    const previousGeneration = generationNumbers[Number(version)];
    if (previousGeneration === undefined) {
      return res.status(404).send(`Only ${generationNumbers.length} versions exist`);
    }
    console.log('Previous Generation: ', previousGeneration); 
    const file = bucket.file(filePath + fileName, {generation: previousGeneration});
    const localFolderPath = './documents/' + folderName + '/'; 
    

    const localFilePath = path.join(localFolderPath, fileName);
    const [fileExists] = await file.exists();
    if (!fileExists) {
      console.log('File does not exist');
      return res.status(404).send('Version not found');
    }
    fs.mkdirSync(localFolderPath, { recursive: true });
    await file.download({ destination: localFilePath });
    console.log(`Previous version downloaded to ${localFilePath}`);
    res.status(200).send(`Generation ${previousGeneration} downloaded to ${localFilePath}`);
  } catch (error) {
    console.error('Error downloading previous version:', error);
    res.status(500).send('Error downloading previous version: ' + error.message);
  }
});

router.post('/lockfolder', async (req, res) => {
  try {
    const bucket = storage.bucket(bucketName);
    console.log("Received bucket name: ", bucketName);
    const folderName = req.body.folderName;
    console.log("Received folder name: ", folderName);
    const retentionPeriod = 3600;

    const folderPath = folderName + '/';
    const [metadata] = await storage.bucket(bucketName).setRetentionPeriod(retentionPeriod);
    console.log(`Bucket ${bucketName} retention period set for ${metadata.retentionPolicy.retentionPeriod} seconds.`);
    res.status(200).send(`Project locked for ${retentionPeriod} s (applies to every folder in the bucket)`);
  }
  catch (error) {
    console.log(error);
    res.status(500).send('Error locking: ' + error.message);
  }
});

router.post('/unlockfolder', async (req, res) => {
  try {
    const bucket = storage.bucket(bucketName);
    console.log("Received bucket name: ", bucketName);
    const folderName = req.body.folderName;
    console.log("Received folder name: ", folderName);

    const folderPath = folderName + '/';
    const [metaData] = await storage.bucket(bucketName).getMetadata();
    console.log(metaData)
    if (metaData.retentionPolicy && metaData.retentionPolicy.isLocked) {
      console.log(`Unable to remove retention period as retention policy is locked for bucket ${bucketName}.`);
    } else {
      const results = await storage.bucket(bucketName).removeRetentionPeriod();
      console.log(`Removed retention period for bucket ${bucketName}.`)
      const versioning = await storage.bucket(bucketName).setMetadata({versioning: {enabled: true}});
      console.log(`Versioning is enabled for bucket ${bucketName}`);
    }
    res.status(200).send('Project unlocked');
  }
  catch (error) {
    console.log(error);
    res.status(500).send('Error unlocking: ' + error.message);
  }
});