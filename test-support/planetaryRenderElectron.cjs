const { app, BrowserWindow } = require('electron');
const { writeFile } = require('node:fs/promises');
const path = require('node:path');

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    width: 1024,
    height: 768,
    useContentSize: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      offscreen: true,
    },
  });
  const captureFrame = async (updateDemo = true) => {
    const updateDemoCode = updateDemo ? 'demo.update(0);' : '';
    await window.webContents.executeJavaScript(
      `new Promise(resolve => requestAnimationFrame(() => { const {demo,engine}=window.terrainInspection; ${updateDemoCode} demo.updateStats(); engine.renderer.render(engine.scene); requestAnimationFrame(resolve); }))`,
    );
    return new Promise((resolve, reject) => {
      const onPaint = (_event, _dirty, image) => {
        clearTimeout(timeout);
        resolve(image);
      };
      const timeout = setTimeout(() => {
        window.webContents.removeListener('paint', onPaint);
        reject(
          new Error('Timed out waiting for an Electron screenshot frame.'),
        );
      }, 10_000);
      window.webContents.once('paint', onPaint);
      window.webContents.invalidate();
    });
  };
  try {
    await window.loadURL(process.argv[2]);
    if (process.env.TERRAIN_CLOUD_VISUAL_DIR) {
      const directory = process.env.TERRAIN_CLOUD_VISUAL_DIR;
      const details = await window.webContents.executeJavaScript(`
        (async () => {
          const { demo, elements, settle } = window.terrainInspection;
          const control = values => Object.assign({ addEventListener() {}, removeEventListener() {} }, values);
          Object.assign(elements, {
            atmospherePreset: control({ value: 'earth-like' }),
            atmosphereStellarElevationOverride: control({ checked: false }),
            atmosphereStellarElevation: control({ value: '45' }),
            cloudEnabled: control({ checked: true }),
          });
          elements.stars.checked = false;
          const system = demo.universe.systems[245];
          const solarSystem = demo.generator.generateSolarSystem(demo.universe, system.id);
          demo.cloudBaselineBodyId = solarSystem.planets[3].id;
          demo.installSolarSystem(system.id, solarSystem, demo.cloudBaselineBodyId);
          document.querySelector('#stats').style.display = 'none';
          await settle(10000000);
          return {
            body: demo.selectedBody.name,
            seed: demo.cloudRenderer.descriptor.seed,
            altitude: demo.cloudRenderer.layer.altitudeMetres,
            thickness: demo.cloudRenderer.layer.thicknessMetres,
          };
        })()
      `);
      const summaries = [];
      for (const [label, altitude, sky, elevation] of [
        ['cloud-reference-orbit', 10000000, false, 40],
        ['cloud-reference-low-orbit', 300000, false, 40],
        ['cloud-reference-above', 50000, false, 40],
        ['cloud-reference-inside', -1, true, 40],
        ['cloud-reference-below', 4000, true, 40],
        ['cloud-reference-surface', 100, true, 40],
        ['cloud-reference-sunset', 100, true, 2],
        ['cloud-reference-night', 100, true, -30],
      ]) {
        const capture = await window.webContents.executeJavaScript(`
          (async () => {
            const { demo, engine, elements, settle } = window.terrainInspection;
            const direction = [
              Math.sin(demo.yaw) * Math.cos(demo.pitch),
              Math.sin(demo.pitch),
              Math.cos(demo.yaw) * Math.cos(demo.pitch),
            ];
            const surfaceHeight = demo.heightSampler(direction);
            const altitude = ${altitude} < 0
              ? Math.max(2, demo.cloudRenderer.layer.altitudeMetres - surfaceHeight)
              : ${altitude};
            await settle(altitude);
            engine.stop();
            demo.update(0);
            const camera = engine.camera;
            const up = camera.position.clone().normalize();
            elements.atmosphereStellarElevationOverride.checked = ${sky};
            elements.atmosphereStellarElevation.value = '${elevation}';
            demo.updateStellarIllumination();
            if (${sky}) {
              const tangent = up.clone().set(0, 1, 0).cross(up).normalize();
              camera.up.copy(up);
              camera.lookAt(camera.position.clone().add(tangent.multiplyScalar(0.9)).addScaledVector(up, 0.43));
              camera.updateMatrixWorld(true);
            }
            demo.atmosphereRenderer?.update(camera, demo.stellarDirection);
            demo.cloudRenderer.update(camera, demo.stellarDirection, demo.cloudTimeSeconds, demo.atmosphereUniforms);
            engine.renderer.render(engine.scene);
            const gl = engine.renderer.renderer.getContext();
            const cloudy = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
            gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, cloudy);
            const png = engine.renderer.renderer.domElement.toDataURL('image/png');
            demo.cloudRenderer.mesh.visible = false;
            engine.renderer.render(engine.scene);
            const clear = new Uint8Array(cloudy.length);
            gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, clear);
            let changedPixels = 0;
            let absoluteChange = 0;
            for (let i = 0; i < clear.length; i += 4) {
              const difference = Math.abs(cloudy[i] - clear[i]) + Math.abs(cloudy[i+1] - clear[i+1]) + Math.abs(cloudy[i+2] - clear[i+2]);
              if (difference > 6) changedPixels++;
              absoluteChange += difference;
            }
            demo.cloudRenderer.mesh.visible = true;
            const result = {
              label: '${label}',
              png,
              altitude,
              referenceAltitude: camera.position.length() - demo.descriptor.radiusMetres,
              layerVisible: demo.cloudRenderer.mesh.visible,
              coverage: demo.cloudRenderer.options.coverage,
              density: demo.cloudRenderer.options.density,
              changedPixels,
              absoluteChange,
            };
            engine.start();
            return result;
          })()
        `);
        await writeFile(
          path.join(directory, `${label}.png`),
          Buffer.from(capture.png.split(',')[1], 'base64'),
        );
        delete capture.png;
        summaries.push(capture);
      }
      console.log(
        `TERRAIN_CLOUD_VISUAL_RESULT=${JSON.stringify({ details, summaries })}`,
      );
      app.exit(0);
      return;
    }
    const atmosphereScreenshotDirectory =
      process.env.TERRAIN_ATMOSPHERE_SCREENSHOT_DIR;
    if (atmosphereScreenshotDirectory) {
      const initialBodyId = await window.webContents.executeJavaScript(`
        (() => {
          const { demo, elements } = window.terrainInspection;
          const diagnosticControl = (values) => Object.assign(
            { addEventListener() {}, removeEventListener() {} },
            values,
          );
          document.querySelector('#stats').style.display = 'none';
          elements.stars.checked = false;
          Object.assign(elements, {
            atmosphereEnabled: diagnosticControl({ checked: true }),
            atmosphereDensity: diagnosticControl({ value: '1' }),
            atmosphereThickness: diagnosticControl({ value: '1' }),
            atmosphereRayleigh: diagnosticControl({ value: '1' }),
            atmosphereMie: diagnosticControl({ value: '1' }),
            atmosphereExposure: diagnosticControl({ value: '1' }),
            atmosphereHaze: diagnosticControl({ value: '1' }),
            atmospherePreset: diagnosticControl({ value: 'generated' }),
            atmosphereTimeOfDay: diagnosticControl({
              value: '12',
              max: '24',
            }),
            atmosphereStellarElevationOverride: diagnosticControl({
              checked: false,
            }),
            atmosphereStellarElevation: diagnosticControl({
              value: '30',
              disabled: true,
            }),
            atmosphereLightAngle: diagnosticControl({ value: '0' }),
            atmosphereQuality: diagnosticControl({ value: '8' }),
          });
          let lowestSite = { elevation: Infinity, yaw: 0, pitch: 0 };
          for (let pitch = -1.2; pitch <= 1.2; pitch += 0.2) {
            for (let yaw = 0; yaw < Math.PI * 2; yaw += 0.2) {
              const horizontal = Math.cos(pitch);
              const elevation = demo.heightSampler([
                Math.sin(yaw) * horizontal,
                Math.sin(pitch),
                Math.cos(yaw) * horizontal,
              ]);
              if (elevation < lowestSite.elevation) {
                lowestSite = { elevation, yaw, pitch };
              }
            }
          }
          demo.yaw = lowestSite.yaw;
          demo.pitch = lowestSite.pitch;
          demo.setObservationAltitudeMetres(100);
          return demo.selectedBody.id;
        })()
      `);
      const cases = [
        ['atmosphere-earth-day', 'earth-like', 100, 1, 1, 1, 1, 0.7],
        ['atmosphere-sunrise', 'earth-like', 100, 1, 1, 1, 1, 0.02],
        ['atmosphere-sunset', 'earth-like', 100, 1, 1, 1, 1, 0.02],
        ['atmosphere-twilight', 'earth-like', 100, 1, 1, 1, 1, -0.12],
        ['atmosphere-night', 'earth-like', 100, 1, 1, 1, 1, -0.55],
        ['atmosphere-dense-alien', 'alien', 100, 3, 1, 1, 1, 0.35],
        ['atmosphere-thin', 'earth-like', 100, 0.12, 1, 1, 1, 0.35],
        ['atmosphere-dusty-desert', 'desert', 100, 1, 1, 1, 1, 0.25],
        ['atmosphere-airless-moon', 'airless', 100, 1, 1, 1, 1, 0.35],
        ['atmosphere-terrain-haze', 'earth-like', 100, 2, 1.4, 1, 1.3, 0.5],
        ['atmosphere-orbital-view', 'earth-like', 10000000, 1, 1, 1, 1, 0.7],
      ];
      const summaries = [];
      for (const [
        label,
        preset,
        altitude,
        density,
        thickness,
        exposure,
        haze,
        targetElevation,
      ] of cases) {
        const summary = await window.webContents.executeJavaScript(`
          (async () => {
            const { demo, elements, settle } = window.terrainInspection;
            let bodyChanged = false;
            if (
              '${label}' !== 'atmosphere-airless-moon' &&
              demo.selectedBody.id !== ${JSON.stringify(initialBodyId)}
            ) {
              demo.selectBody(${JSON.stringify(initialBodyId)});
              bodyChanged = true;
            }
            if ('${label}' === 'atmosphere-airless-moon') {
              const moon = [...demo.bodyById.values()].find(
                (body) => typeof body.parentPlanetId === 'string',
              );
              if (!moon) throw new Error('No generated moon is available.');
              demo.selectBody(moon.id);
              bodyChanged = true;
            }
            elements.atmospherePreset.value = '${preset}';
            elements.atmosphereDensity.value = '${density}';
            elements.atmosphereThickness.value = '${thickness}';
            elements.atmosphereExposure.value = '${exposure}';
            elements.atmosphereHaze.value = '${haze}';
            if ('${label}' === 'atmosphere-terrain-haze') {
              demo.yaw = 1.5;
            }
            demo.setObservationAltitudeMetres(${altitude});
            const period = Math.max(
              0.5,
              demo.selectedBody.rotationPeriodHours ?? 24,
            );
            const morning = '${label}' === 'atmosphere-sunrise';
            const evening = '${label}' === 'atmosphere-sunset';
            let best = { score: Infinity, hours: period / 2 };
            for (let index = 0; index <= 240; index += 1) {
              const hours = (period * index) / 240;
              if (morning && hours > period / 2) continue;
              if (evening && hours < period / 2) continue;
              demo.atmosphereTimeOfDayHours = hours;
              demo.updateStellarIllumination();
              const up = demo.engine.camera.position.clone().normalize();
              const direction = demo.stellarDirection.clone().normalize();
              const dot = direction.dot(up);
              const elevation = Math.asin(Math.max(-1, Math.min(1, dot)));
              const score = Math.abs(elevation - ${targetElevation});
              if (score < best.score) best = { score, hours, elevation };
            }
            demo.atmosphereTimeOfDayHours = best.hours;
            demo.updateStellarIllumination();
            demo.updateAtmosphereProfile();
            if ('${label}' === 'atmosphere-orbital-view') {
              await settle(${altitude});
            } else if (bodyChanged || '${label}' === 'atmosphere-sunrise' ||
                '${label}' === 'atmosphere-sunset' ||
                '${label}' === 'atmosphere-terrain-haze' ||
                '${label}' === 'atmosphere-earth-day') {
              await settle(${altitude});
            } else {
              await new Promise((resolve) => setTimeout(resolve, 250));
            }
            demo.update(0);
            let orientToSun = false;
            if (
              '${label}' === 'atmosphere-sunrise' ||
              '${label}' === 'atmosphere-sunset' ||
              '${label}' === 'atmosphere-twilight'
            ) {
              const camera = demo.engine.camera;
              const up = camera.position.clone().normalize();
              const view = demo.stellarDirection.clone().normalize();
              if ('${label}' === 'atmosphere-twilight') {
                view.addScaledVector(up, -view.dot(up));
                view.normalize().addScaledVector(up, 0.06).normalize();
              }
              camera.up.copy(up);
              camera.lookAt(camera.position.clone().add(view));
              camera.updateMatrixWorld(true);
              demo.atmosphereRenderer?.update(camera, demo.stellarDirection);
              orientToSun = true;
            }
            demo.updateStats();
            return {
              label: '${label}',
              bodyId: demo.selectedBody.id,
              altitudeMetres: Math.max(
                0,
                demo.engine.camera.position.length() - demo.descriptor.radiusMetres,
              ),
              localTimeHours: best.hours,
              stellarElevationDegrees:
                (Math.asin(
                  Math.max(
                    -1,
                    Math.min(
                      1,
                      demo.stellarDirection
                        .clone()
                        .normalize()
                        .dot(demo.engine.camera.position.clone().normalize()),
                    ),
                  ),
                ) *
                  180) /
                Math.PI,
              orientToSun,
            };
          })()
        `);
        const image = await captureFrame(!summary.orientToSun);
        await writeFile(
          path.join(atmosphereScreenshotDirectory, `${label}.png`),
          image.toPNG(),
        );
        summaries.push(summary);
      }

      const approach = [];
      for (const [altitude, label] of [
        [1000000, '1000km'],
        [100000, '100km'],
        [10000, '10km'],
        [1000, '1km'],
      ]) {
        await window.webContents.executeJavaScript(`
          (async () => {
            const { demo } = window.terrainInspection;
            demo.elements.atmospherePreset.value = 'earth-like';
            demo.updateAtmosphereProfile();
            demo.setObservationAltitudeMetres(${altitude});
            await new Promise((resolve) => setTimeout(resolve, 450));
            demo.update(0);
            demo.updateStats();
          })()
        `);
        const image = await captureFrame();
        await writeFile(
          path.join(
            atmosphereScreenshotDirectory,
            `atmosphere-approach-${label}.png`,
          ),
          image.toPNG(),
        );
        approach.push(label);
      }
      await window.webContents.executeJavaScript(
        `(() => {
          const { demo, elements } = window.terrainInspection;
          demo.selectBody(${JSON.stringify(initialBodyId)});
          elements.stars.checked = true;
          demo.diagnosticStars.points.visible = true;
        })()`,
      );
      console.log(
        `TERRAIN_ATMOSPHERE_SCREENSHOTS=${JSON.stringify({ summaries, approach })}`,
      );
    }
    if (process.env.TERRAIN_PERFORMANCE_PROFILE) {
      await window.webContents.executeJavaScript(`
        (() => {
          const cloud = window.terrainInspection.demo.cloudRenderer;
          if (!cloud) throw new Error('The benchmark body has no cloud profile.');
          cloud.setOptions({ coverage: 0.7, density: 1, altitudeMetres: cloud.layer.altitudeMetres * 4 });
          if (${Boolean(process.env.TERRAIN_CLOUDS_DISABLED)}) cloud.mesh.visible = false;
        })()
      `);
      if (process.env.TERRAIN_ATMOSPHERE_DISABLED) {
        await window.webContents.executeJavaScript(
          'window.terrainInspection.demo.atmosphereRenderer.mesh.visible = false',
        );
      }
      const result = await window.webContents.executeJavaScript(
        `import('/test-support/planetaryRender.js').then(() => window.terrainInspection.runPerformanceBenchmark(${JSON.stringify(
          {
            continuousApproachOnly: Boolean(
              process.env.TERRAIN_CONTINUOUS_APPROACH_ONLY,
            ),
            approachProfile: process.env.TERRAIN_APPROACH_PROFILE ?? null,
          },
        )}))`,
      );
      console.log(`TERRAIN_PERFORMANCE_RESULT=${JSON.stringify(result)}`);
      app.exit(0);
      return;
    }
    await window.webContents.executeJavaScript(`
      (() => {
        const { demo, engine, elements } = window.terrainInspection;
        const previousSystem = demo.solarSystem;
        const previousBodyId = demo.selectedBody.id;
        const baselineSystem = demo.universe.systems[245];
        const baselineSolarSystem = demo.generator.generateSolarSystem(demo.universe, baselineSystem.id);
        const baselineBodyId = baselineSolarSystem.planets[3].id;
        demo.installSolarSystem(baselineSystem.id, baselineSolarSystem, baselineBodyId);
        if (elements.bodySelect.value !== baselineBodyId || demo.selectedBody.id !== baselineBodyId) {
          throw new Error('The selected cloud reference body and body control disagree.');
        }
        demo.installSolarSystem(previousSystem.systemId, previousSystem, previousBodyId);
        if (!demo.cloudRenderer) throw new Error('The render test requires a cloud profile.');
        engine.stop();
        const camera = engine.camera;
        const up = camera.position.clone().normalize();
        camera.position.copy(up).multiplyScalar(demo.descriptor.radiusMetres + demo.cloudRenderer.layer.altitudeMetres * 0.5);
        camera.up.set(0, 1, 0);
        camera.lookAt(camera.position.clone().add(up));
        camera.updateMatrixWorld(true);
        demo.terrainGroup.visible = false;
        if (demo.atmosphereRenderer) demo.atmosphereRenderer.mesh.visible = false;
        demo.cloudRenderer.setOptions({ coverage: 1, density: 1 });
        demo.cloudRenderer.update(camera, up, 0);
      })()
    `);
    const cloudDifferences = await window.webContents.executeJavaScript(`
      (() => {
        const { demo, engine } = window.terrainInspection;
        const gl = engine.renderer.renderer.getContext();
        const read = () => {
          engine.renderer.render(engine.scene);
          const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
          gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          return pixels;
        };
        const cloudy = read();
        demo.cloudRenderer.mesh.visible = false;
        const clear = read();
        let differences = 0;
        for (let i = 0; i < cloudy.length; i += 4) {
          if (cloudy[i] !== clear[i] || cloudy[i + 1] !== clear[i + 1] || cloudy[i + 2] !== clear[i + 2]) differences++;
        }
        return differences;
      })()
    `);
    if (cloudDifferences < 100) {
      throw new Error(`Cloud shader changed only ${cloudDifferences} pixels.`);
    }
    await window.webContents.executeJavaScript(`
      (() => {
        const { demo, engine } = window.terrainInspection;
        demo.terrainGroup.visible = true;
        demo.selectBody(demo.selectedBody.id);
        engine.start();
      })()
    `);
    const surfaceScreenshot = process.env.TERRAIN_SURFACE_SMOKE_SCREENSHOT;
    if (surfaceScreenshot) {
      await window.webContents.executeJavaScript(
        'window.terrainInspection.settle(2).then(() => window.terrainInspection.demo.spawnOnSurface())',
      );
      const image = await captureFrame();
      await writeFile(surfaceScreenshot, image.toPNG());
      await window.webContents.executeJavaScript(
        'window.terrainInspection.demo.returnToOrbit()',
      );
    }
    const screenshotDirectory = process.env.TERRAIN_SCREENSHOT_DIR;
    if (screenshotDirectory) {
      const measurements = [];
      for (const [altitude, label] of [
        [10_000_000, '10000km'],
        [1_000_000, '1000km'],
        [100_000, '100km'],
        [10_000, '10km'],
        [1_000, '1km'],
        [100, '100m'],
        [2, '2m'],
      ]) {
        const diagnostics = await window.webContents.executeJavaScript(
          `window.terrainInspection.settle(${altitude})`,
        );
        measurements.push(diagnostics);
        const image = await captureFrame();
        await writeFile(
          path.join(screenshotDirectory, `terrain-resolution-${label}.png`),
          image.toPNG(),
        );
      }
      await window.webContents.executeJavaScript(
        'window.terrainInspection.elements.wireframe.checked = true; new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
      );
      const image = await captureFrame();
      await writeFile(
        path.join(screenshotDirectory, 'terrain-resolution-wireframe.png'),
        image.toPNG(),
      );
      await window.webContents.executeJavaScript(
        'window.terrainInspection.elements.wireframe.checked = false',
      );
      console.log(`TERRAIN_ALTITUDES=${JSON.stringify(measurements)}`);
    }
    const result = await window.webContents.executeJavaScript(
      "import('/test-support/planetaryRender.js').then(module => module.runRenderingRegression())",
    );
    console.log(`TERRAIN_RENDER_RESULT=${JSON.stringify(result)}`);
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
