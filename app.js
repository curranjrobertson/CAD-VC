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

router.post('/folderSync', async (req, res) => {
  try {
    console.log("Received bucket name: " + bucketName);
    const folderName = req.body.folderName;
    console.log("Received folder name: ", folderName);

    const bucket = storage.bucket(bucketName);
    const filePath = folderName + '/';
    console.log("FilePath: ", filePath);

    const localFolderPath = documentsFilePath + '/' + 'CAD-VC' + '/' + bucketName + '/' + folderName + '/'; 

    fs.mkdirSync(localFolderPath, { recursive: true }); 

    const [cloudFiles] = await bucket.getFiles({ prefix: filePath }); 

    for (const cloudFile of cloudFiles) {
      if (cloudFile.name === filePath) continue; // folder marker object, not a CAD file
      const localFileName = path.basename(cloudFile.name);
      const localFilePath = path.join(localFolderPath, localFileName);

      try {
        const localStat = fs.existsSync(localFilePath) ? fs.statSync(localFilePath) : null;
        const cloudUpdatedTimestamp = new Date(cloudFile.metadata.updated);
        const timestampThreshold = 1000; 

        if (localStat) {
          const localTimestamp = localStat.mtime.getTime();
          console.log('Local Time Stamp: ', localStat.mtime.getTime());
          const cloudTimestamp = new Date(cloudUpdatedTimestamp).getTime();
          console.log('Cloud Time Stamp: ', cloudTimestamp);

          const timestampDifference = (localTimestamp - cloudTimestamp);
          console.log('Timestamp Difference: ', timestampDifference);

          if (timestampDifference > timestampThreshold) {
            console.log(`Local file ${localFileName} is newer. Uploading to cloud.`);
            await bucket.upload(localFilePath, { destination: filePath + localFileName });
          } else {
            console.log(`Cloud file ${localFileName} is newer or timestamps are the same. Downloading from cloud.`);
            await cloudFile.download({ destination: localFilePath });
          }
        } else {
          console.log(`Local file ${localFileName} does not exist. Downloading from cloud.`);
          await cloudFile.download({ destination: localFilePath });
        }
        
      } catch (error) {
        console.error(`Error processing file ${localFileName}:`, error);
      }
    }

    res.status(200).send('Folder synced successfully');
    console.log('Folder synced successfully');
  } catch (error) {
    console.error(error);
    res.status(500).send('Error syncing folder');
    console.log('Error syncing folder');
  }
});

router.post('/upload', upload.single('file'), async (req, res) => {
  try {
    const filename = req.file.originalname;
    console.log("Recieved file name: ", filename);
    const folderName = req.body.folderName;

    const bucket = storage.bucket(bucketName);
    const emptyFilePath = folderName + '/';
    console.log("EmptyFilePath: ", emptyFilePath);
    const file = bucket.file(emptyFilePath + filename);
    await file.save(req.file.buffer, { resumable: false });

    res.status(200).send('File uploaded successfully');
    console.log('File uploaded successfully');
  } catch (error) {
    console.error(error);
    res.status(error.code === 403 ? 409 : 500).send('Error uploading file: ' + error.message);
    console.log('Error uploading file');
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