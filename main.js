// Vertex shader
const vertexShaderSource = `
    attribute vec2 a_position;
    attribute vec2 a_texCoord;
    varying vec2 v_texCoord;
    uniform float u_scale;
    uniform vec2 u_offset;
    uniform vec2 u_canvasSize;
    uniform vec2 u_imageSize;

    void main() {
        gl_Position = vec4(a_position, 0.0, 1.0);

        // Вычисляем aspect ratio
        float canvasAspect = u_canvasSize.x / u_canvasSize.y;
        float imageAspect = u_imageSize.x / u_imageSize.y;

        vec2 scale2d = vec2(1.0, 1.0);
        if (canvasAspect > imageAspect) {
            // Canvas шире - масштабируем по X
            scale2d.x = imageAspect / canvasAspect;
        } else {
            // Canvas выше - масштабируем по Y
            scale2d.y = canvasAspect / imageAspect;
        }

        // Применяем масштабирование и сдвиг к текстурным координатам
        vec2 centered = a_texCoord - 0.5;
        centered = centered / scale2d;
        centered = centered / u_scale;
        centered = centered - u_offset;
        v_texCoord = centered + 0.5;
    }
`;

// Fragment shader
const fragmentShaderSource = `
    precision mediump float;

    varying vec2 v_texCoord;
    uniform sampler2D u_image;
    uniform float u_threshold;
    uniform bool u_showOriginal;
    uniform float u_smoothing;
    uniform vec2 u_resolution;

    void main() {
        // Проверяем, находятся ли текстурные координаты в пределах [0, 1]
        if (v_texCoord.x < 0.0 || v_texCoord.x > 1.0 || v_texCoord.y < 0.0 || v_texCoord.y > 1.0) {
            // Рисуем черный цвет за пределами изображения
            gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
            return;
        }

        if (u_showOriginal) {
            // Показываем оригинал
            vec4 color = texture2D(u_image, v_texCoord);
            gl_FragColor = color;
        } else {
            vec4 color;

            // Применяем сглаживание если нужно
            if (u_smoothing > 0.5) {
                vec2 texelSize = 1.0 / u_resolution;
                vec4 sum = vec4(0.0);
                float count = 0.0;

                // Box blur с фиксированным максимальным радиусом
                const float MAX_RADIUS = 50.0;
                for (float x = -MAX_RADIUS; x <= MAX_RADIUS; x += 1.0) {
                    for (float y = -MAX_RADIUS; y <= MAX_RADIUS; y += 1.0) {
                        // Проверяем, находимся ли в пределах нужного радиуса
                        if (abs(x) <= u_smoothing && abs(y) <= u_smoothing) {
                            vec2 offset = vec2(x, y) * texelSize;
                            vec2 sampleCoord = v_texCoord + offset;
                            // Проверяем, что координаты для сэмплирования в пределах текстуры
                            if (sampleCoord.x >= 0.0 && sampleCoord.x <= 1.0 && sampleCoord.y >= 0.0 && sampleCoord.y <= 1.0) {
                                sum += texture2D(u_image, sampleCoord);
                                count += 1.0;
                            }
                        }
                    }
                }

                if (count > 0.0) {
                    color = sum / count;
                } else {
                    color = texture2D(u_image, v_texCoord);
                }
            } else {
                color = texture2D(u_image, v_texCoord);
            }

            // Конвертируем в grayscale по правильной формуле (luminance)
            float gray = 0.299 * color.r + 0.587 * color.g + 0.114 * color.b;

            // Применяем threshold
            float bw = step(u_threshold, gray);

            gl_FragColor = vec4(bw, bw, bw, color.a);
        }
    }
`;

class ImageShaderApp {
    constructor() {
        this.canvas = document.getElementById('glCanvas');
        this.gl = this.canvas.getContext('webgl');
        this.minimapCanvas = document.getElementById('minimapCanvas');
        this.minimapCtx = this.minimapCanvas.getContext('2d');
        this.loadedImage = null;

        // Устанавливаем размеры minimap canvas
        this.minimapCanvas.width = 200;
        this.minimapCanvas.height = 150;

        if (!this.gl) {
            alert('WebGL не поддерживается в вашем браузере');
            return;
        }

        this.threshold = 0.5;
        this.smoothing = 0.0;
        this.imageWidth = 0;
        this.imageHeight = 0;
        this.toggleSpeed = 1000;
        this.showOriginal = false;
        this.toggleInterval = null;
        this.imageLoaded = false;
        this.displayMode = 'auto'; // 'auto', 'original', 'bw'

        // Параметры трансформации
        this.scale = 1.0;
        this.offsetX = 0.0;
        this.offsetY = 0.0;
        this.isDragging = false;
        this.lastMouseX = 0;
        this.lastMouseY = 0;

        this.initShaders();
        this.initBuffers();
        this.initEventListeners();
    }

    initShaders() {
        const vertexShader = this.createShader(this.gl.VERTEX_SHADER, vertexShaderSource);
        const fragmentShader = this.createShader(this.gl.FRAGMENT_SHADER, fragmentShaderSource);

        this.program = this.gl.createProgram();
        this.gl.attachShader(this.program, vertexShader);
        this.gl.attachShader(this.program, fragmentShader);
        this.gl.linkProgram(this.program);

        if (!this.gl.getProgramParameter(this.program, this.gl.LINK_STATUS)) {
            console.error('Ошибка линковки программы:', this.gl.getProgramInfoLog(this.program));
            return;
        }

        this.gl.useProgram(this.program);

        // Получаем locations
        this.positionLocation = this.gl.getAttribLocation(this.program, 'a_position');
        this.texCoordLocation = this.gl.getAttribLocation(this.program, 'a_texCoord');
        this.thresholdLocation = this.gl.getUniformLocation(this.program, 'u_threshold');
        this.showOriginalLocation = this.gl.getUniformLocation(this.program, 'u_showOriginal');
        this.smoothingLocation = this.gl.getUniformLocation(this.program, 'u_smoothing');
        this.resolutionLocation = this.gl.getUniformLocation(this.program, 'u_resolution');
        this.scaleLocation = this.gl.getUniformLocation(this.program, 'u_scale');
        this.offsetLocation = this.gl.getUniformLocation(this.program, 'u_offset');
        this.canvasSizeLocation = this.gl.getUniformLocation(this.program, 'u_canvasSize');
        this.imageSizeLocation = this.gl.getUniformLocation(this.program, 'u_imageSize');
    }

    createShader(type, source) {
        const shader = this.gl.createShader(type);
        this.gl.shaderSource(shader, source);
        this.gl.compileShader(shader);

        if (!this.gl.getShaderParameter(shader, this.gl.COMPILE_STATUS)) {
            console.error('Ошибка компиляции шейдера:', this.gl.getShaderInfoLog(shader));
            this.gl.deleteShader(shader);
            return null;
        }

        return shader;
    }

    initBuffers() {
        // Позиции вершин (два треугольника для quad)
        const positions = new Float32Array([
            -1, -1,
             1, -1,
            -1,  1,
            -1,  1,
             1, -1,
             1,  1,
        ]);

        const positionBuffer = this.gl.createBuffer();
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, positionBuffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, positions, this.gl.STATIC_DRAW);
        this.gl.enableVertexAttribArray(this.positionLocation);
        this.gl.vertexAttribPointer(this.positionLocation, 2, this.gl.FLOAT, false, 0, 0);

        // Текстурные координаты
        const texCoords = new Float32Array([
            0, 1,
            1, 1,
            0, 0,
            0, 0,
            1, 1,
            1, 0,
        ]);

        const texCoordBuffer = this.gl.createBuffer();
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, texCoordBuffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, texCoords, this.gl.STATIC_DRAW);
        this.gl.enableVertexAttribArray(this.texCoordLocation);
        this.gl.vertexAttribPointer(this.texCoordLocation, 2, this.gl.FLOAT, false, 0, 0);
    }

    loadImage(file) {
        const reader = new FileReader();

        reader.onload = (e) => {
            const image = new Image();

            image.onload = () => {
                this.loadedImage = image;
                this.setupTexture(image);
                this.imageLoaded = true;
                this.canvas.style.cursor = 'grab';
                this.minimapCanvas.style.display = 'block';
                document.getElementById('saveButton').disabled = false;
                this.resetView();
                this.startToggleAnimation();
                this.render();
            };

            image.src = e.target.result;
        };

        reader.readAsDataURL(file);
    }

    setupTexture(image) {
        // Сохраняем размеры изображения
        this.imageWidth = image.width;
        this.imageHeight = image.height;

        // Устанавливаем размер canvas под размер контейнера
        this.resizeCanvas();
        window.addEventListener('resize', () => this.resizeCanvas());

        // Создаем текстуру
        const texture = this.gl.createTexture();
        this.gl.bindTexture(this.gl.TEXTURE_2D, texture);

        // Устанавливаем параметры текстуры
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_S, this.gl.CLAMP_TO_EDGE);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_T, this.gl.CLAMP_TO_EDGE);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.gl.LINEAR);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MAG_FILTER, this.gl.LINEAR);

        // Загружаем изображение в текстуру
        this.gl.texImage2D(
            this.gl.TEXTURE_2D,
            0,
            this.gl.RGBA,
            this.gl.RGBA,
            this.gl.UNSIGNED_BYTE,
            image
        );
    }

    render() {
        if (!this.imageLoaded) return;

        this.gl.clearColor(0, 0, 0, 1);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT);

        this.gl.uniform1f(this.thresholdLocation, this.threshold);
        this.gl.uniform1f(this.smoothingLocation, this.smoothing);
        this.gl.uniform2f(this.resolutionLocation, this.imageWidth, this.imageHeight);
        this.gl.uniform1f(this.scaleLocation, this.scale);
        this.gl.uniform2f(this.offsetLocation, this.offsetX, this.offsetY);
        this.gl.uniform2f(this.canvasSizeLocation, this.canvas.width, this.canvas.height);
        this.gl.uniform2f(this.imageSizeLocation, this.imageWidth, this.imageHeight);

        // Определяем что показывать в зависимости от режима
        let showOriginal;
        if (this.displayMode === 'auto') {
            showOriginal = this.showOriginal;
        } else if (this.displayMode === 'original') {
            showOriginal = true;
        } else { // 'bw'
            showOriginal = false;
        }

        this.gl.uniform1i(this.showOriginalLocation, showOriginal);

        this.gl.drawArrays(this.gl.TRIANGLES, 0, 6);

        // Обновляем мини-карту
        this.renderMinimap();
    }

    startToggleAnimation() {
        if (this.toggleInterval) {
            clearInterval(this.toggleInterval);
        }

        // Запускаем анимацию только в режиме auto
        if (this.displayMode === 'auto') {
            this.toggleInterval = setInterval(() => {
                this.showOriginal = !this.showOriginal;
                this.render();
            }, this.toggleSpeed);
        }
    }

    stopToggleAnimation() {
        if (this.toggleInterval) {
            clearInterval(this.toggleInterval);
            this.toggleInterval = null;
        }
    }

    setThreshold(value) {
        // Конвертируем из диапазона 1-100 в 0.0-1.0
        this.threshold = value / 100;
        this.render();
    }

    setSmoothing(value) {
        this.smoothing = value;
        this.render();
    }

    setToggleSpeed(value) {
        this.toggleSpeed = value;
        if (this.imageLoaded) {
            this.startToggleAnimation();
        }
    }

    initEventListeners() {
        // Загрузка файла
        document.getElementById('fileInput').addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (file) {
                this.loadImage(file);
            }
        });

        // Слайдер порога
        const thresholdSlider = document.getElementById('threshold');
        const thresholdValue = document.getElementById('thresholdValue');

        thresholdSlider.addEventListener('input', (e) => {
            const value = parseInt(e.target.value);
            thresholdValue.textContent = value;
            this.setThreshold(value);
        });

        // Слайдер сглаживания
        const smoothingSlider = document.getElementById('smoothing');
        const smoothingValue = document.getElementById('smoothingValue');

        smoothingSlider.addEventListener('input', (e) => {
            const value = parseFloat(e.target.value);
            smoothingValue.textContent = value.toFixed(1);
            this.setSmoothing(value);
        });

        // Слайдер скорости переключения
        const toggleSpeedSlider = document.getElementById('toggleSpeed');
        const toggleSpeedValue = document.getElementById('toggleSpeedValue');

        toggleSpeedSlider.addEventListener('input', (e) => {
            const value = parseInt(e.target.value);
            toggleSpeedValue.textContent = (value / 1000).toFixed(1) + 's';
            this.setToggleSpeed(value);
        });

        // Radio buttons для режима отображения
        const displayModeRadios = document.querySelectorAll('input[name="displayMode"]');
        displayModeRadios.forEach(radio => {
            radio.addEventListener('change', (e) => {
                this.displayMode = e.target.value;

                if (this.displayMode === 'auto') {
                    // Включаем автоматическое переключение
                    if (this.imageLoaded) {
                        this.startToggleAnimation();
                    }
                } else {
                    // Останавливаем автоматическое переключение
                    this.stopToggleAnimation();
                    this.render();
                }
            });
        });

        // Обработчик нажатия пробела для переключения между оригиналом и ч/б
        document.addEventListener('keydown', (e) => {
            if (e.code === 'Space' && this.imageLoaded) {
                e.preventDefault(); // Предотвращаем прокрутку страницы

                // Переключаем между original и bw
                if (this.displayMode === 'original') {
                    this.displayMode = 'bw';
                    document.getElementById('modeBW').checked = true;
                } else if (this.displayMode === 'bw') {
                    this.displayMode = 'original';
                    document.getElementById('modeOriginal').checked = true;
                } else {
                    // Если в режиме auto, переключаем на original
                    this.displayMode = 'original';
                    document.getElementById('modeOriginal').checked = true;
                }

                // Останавливаем анимацию если она была
                this.stopToggleAnimation();
                this.render();
            }
        });

        // Обработчики для зума и перемещения
        this.canvas.addEventListener('wheel', (e) => {
            if (!this.imageLoaded) return;
            e.preventDefault();

            const zoomSpeed = 0.001;
            const delta = -e.deltaY * zoomSpeed;
            const newScale = Math.max(0.1, Math.min(10, this.scale * (1 + delta)));

            // Зумируем относительно позиции курсора
            const rect = this.canvas.getBoundingClientRect();
            const mouseX = (e.clientX - rect.left) / rect.width;
            const mouseY = (e.clientY - rect.top) / rect.height;

            // Центрируем относительно (0.5, 0.5)
            const mouseDX = mouseX - 0.5;
            const mouseDY = mouseY - 0.5;

            // Корректируем offset при зуме
            const scaleDiff = newScale / this.scale;
            this.offsetX = this.offsetX * scaleDiff;
            this.offsetY = this.offsetY * scaleDiff;

            this.scale = newScale;
            this.render();
        });

        this.canvas.addEventListener('mousedown', (e) => {
            if (!this.imageLoaded) return;
            this.isDragging = true;
            this.lastMouseX = e.clientX;
            this.lastMouseY = e.clientY;
            this.canvas.style.cursor = 'grabbing';
        });

        this.canvas.addEventListener('mousemove', (e) => {
            if (!this.isDragging || !this.imageLoaded) return;

            const dx = e.clientX - this.lastMouseX;
            const dy = e.clientY - this.lastMouseY;

            this.lastMouseX = e.clientX;
            this.lastMouseY = e.clientY;

            // Перемещаем картинку
            const rect = this.canvas.getBoundingClientRect();
            this.offsetX += (dx / rect.width) * (1.0 / this.scale);
            this.offsetY += (dy / rect.height) * (1.0 / this.scale);

            this.render();
        });

        this.canvas.addEventListener('mouseup', () => {
            this.isDragging = false;
            this.canvas.style.cursor = 'grab';
        });

        this.canvas.addEventListener('mouseleave', () => {
            this.isDragging = false;
            this.canvas.style.cursor = 'grab';
        });

        // Устанавливаем курсор grab когда изображение загружено
        if (this.imageLoaded) {
            this.canvas.style.cursor = 'grab';
        }

        // Двойной клик для сброса вида
        this.canvas.addEventListener('dblclick', () => {
            if (!this.imageLoaded) return;
            this.resetView();
        });

        // Кнопка сохранения
        document.getElementById('saveButton').addEventListener('click', () => {
            this.saveImage();
        });

        // Touch события
        let touchStartDistance = 0;
        let touchStartScale = 1.0;
        let touchStartOffset = { x: 0, y: 0 };

        this.canvas.addEventListener('touchstart', (e) => {
            if (!this.imageLoaded) return;
            e.preventDefault();

            if (e.touches.length === 1) {
                // Одно касание - перемещение
                this.isDragging = true;
                this.lastMouseX = e.touches[0].clientX;
                this.lastMouseY = e.touches[0].clientY;
            } else if (e.touches.length === 2) {
                // Два касания - масштабирование
                this.isDragging = false;
                const dx = e.touches[1].clientX - e.touches[0].clientX;
                const dy = e.touches[1].clientY - e.touches[0].clientY;
                touchStartDistance = Math.sqrt(dx * dx + dy * dy);
                touchStartScale = this.scale;
                touchStartOffset = { x: this.offsetX, y: this.offsetY };
            }
        }, { passive: false });

        this.canvas.addEventListener('touchmove', (e) => {
            if (!this.imageLoaded) return;
            e.preventDefault();

            if (e.touches.length === 1 && this.isDragging) {
                // Перемещение
                const dx = e.touches[0].clientX - this.lastMouseX;
                const dy = e.touches[0].clientY - this.lastMouseY;

                this.lastMouseX = e.touches[0].clientX;
                this.lastMouseY = e.touches[0].clientY;

                const rect = this.canvas.getBoundingClientRect();
                this.offsetX += (dx / rect.width) * (1.0 / this.scale);
                this.offsetY += (dy / rect.height) * (1.0 / this.scale);

                this.render();
            } else if (e.touches.length === 2) {
                // Масштабирование
                const dx = e.touches[1].clientX - e.touches[0].clientX;
                const dy = e.touches[1].clientY - e.touches[0].clientY;
                const distance = Math.sqrt(dx * dx + dy * dy);

                const scaleChange = distance / touchStartDistance;
                const newScale = Math.max(0.1, Math.min(10, touchStartScale * scaleChange));

                // Корректируем offset при зуме
                const scaleDiff = newScale / this.scale;
                this.offsetX = touchStartOffset.x * scaleDiff;
                this.offsetY = touchStartOffset.y * scaleDiff;

                this.scale = newScale;
                this.render();
            }
        }, { passive: false });

        this.canvas.addEventListener('touchend', (e) => {
            if (e.touches.length === 0) {
                this.isDragging = false;
            }
        });
    }

    renderMinimap() {
        if (!this.imageLoaded || !this.loadedImage) return;

        const ctx = this.minimapCtx;
        const canvas = this.minimapCanvas;

        // Очищаем canvas
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Вычисляем масштаб для миниатюры
        const scaleX = canvas.width / this.imageWidth;
        const scaleY = canvas.height / this.imageHeight;
        const scale = Math.min(scaleX, scaleY);

        const miniWidth = this.imageWidth * scale;
        const miniHeight = this.imageHeight * scale;
        const offsetX = (canvas.width - miniWidth) / 2;
        const offsetY = (canvas.height - miniHeight) / 2;

        // Рисуем изображение
        ctx.drawImage(this.loadedImage, offsetX, offsetY, miniWidth, miniHeight);

        // Рисуем рамку вокруг изображения
        ctx.strokeStyle = '#666';
        ctx.lineWidth = 1;
        ctx.strokeRect(offsetX, offsetY, miniWidth, miniHeight);

        // Вычисляем видимую область
        // Размер видимой области в текстурных координатах
        const visibleWidth = 1.0 / this.scale;
        const visibleHeight = 1.0 / this.scale;

        // Центр видимой области в текстурных координатах (0-1)
        const centerX = 0.5 + this.offsetX;
        const centerY = 0.5 + this.offsetY;

        // Границы видимой области
        const left = centerX - visibleWidth / 2;
        const right = centerX + visibleWidth / 2;
        const top = centerY - visibleHeight / 2;
        const bottom = centerY + visibleHeight / 2;

        // Преобразуем в координаты мини-карты
        const viewX = offsetX + left * miniWidth;
        const viewY = offsetY + top * miniHeight;
        const viewWidth = (right - left) * miniWidth;
        const viewHeight = (bottom - top) * miniHeight;

        // Рисуем прямоугольник видимой области
        ctx.strokeStyle = '#4CAF50';
        ctx.lineWidth = 2;
        ctx.strokeRect(viewX, viewY, viewWidth, viewHeight);

        // Заполняем полупрозрачным цветом
        ctx.fillStyle = 'rgba(76, 175, 80, 0.2)';
        ctx.fillRect(viewX, viewY, viewWidth, viewHeight);
    }

    resizeCanvas() {
        const container = this.canvas.parentElement;
        const width = container.clientWidth;
        const height = container.clientHeight;

        this.canvas.width = width;
        this.canvas.height = height;
        this.gl.viewport(0, 0, width, height);

        if (this.imageLoaded) {
            this.render();
        }
    }

    resetView() {
        this.scale = 1.0;
        this.offsetX = 0.0;
        this.offsetY = 0.0;
        this.render();
    }

    saveImage() {
        if (!this.imageLoaded) return;

        // Создаем временный canvas для сохранения
        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = this.imageWidth;
        tempCanvas.height = this.imageHeight;
        const tempGl = tempCanvas.getContext('webgl');

        if (!tempGl) {
            alert('Не удалось создать временный WebGL контекст');
            return;
        }

        // Копируем шейдерную программу
        const vertexShader = this.createShaderForContext(tempGl, tempGl.VERTEX_SHADER, vertexShaderSource);
        const fragmentShader = this.createShaderForContext(tempGl, tempGl.FRAGMENT_SHADER, fragmentShaderSource);

        const program = tempGl.createProgram();
        tempGl.attachShader(program, vertexShader);
        tempGl.attachShader(program, fragmentShader);
        tempGl.linkProgram(program);
        tempGl.useProgram(program);

        // Настраиваем viewport
        tempGl.viewport(0, 0, this.imageWidth, this.imageHeight);

        // Получаем locations
        const positionLocation = tempGl.getAttribLocation(program, 'a_position');
        const texCoordLocation = tempGl.getAttribLocation(program, 'a_texCoord');
        const thresholdLocation = tempGl.getUniformLocation(program, 'u_threshold');
        const showOriginalLocation = tempGl.getUniformLocation(program, 'u_showOriginal');
        const smoothingLocation = tempGl.getUniformLocation(program, 'u_smoothing');
        const resolutionLocation = tempGl.getUniformLocation(program, 'u_resolution');
        const scaleLocation = tempGl.getUniformLocation(program, 'u_scale');
        const offsetLocation = tempGl.getUniformLocation(program, 'u_offset');

        // Создаем буферы
        const positions = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
        const positionBuffer = tempGl.createBuffer();
        tempGl.bindBuffer(tempGl.ARRAY_BUFFER, positionBuffer);
        tempGl.bufferData(tempGl.ARRAY_BUFFER, positions, tempGl.STATIC_DRAW);
        tempGl.enableVertexAttribArray(positionLocation);
        tempGl.vertexAttribPointer(positionLocation, 2, tempGl.FLOAT, false, 0, 0);

        const texCoords = new Float32Array([0, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 0]);
        const texCoordBuffer = tempGl.createBuffer();
        tempGl.bindBuffer(tempGl.ARRAY_BUFFER, texCoordBuffer);
        tempGl.bufferData(tempGl.ARRAY_BUFFER, texCoords, tempGl.STATIC_DRAW);
        tempGl.enableVertexAttribArray(texCoordLocation);
        tempGl.vertexAttribPointer(texCoordLocation, 2, tempGl.FLOAT, false, 0, 0);

        // Создаем и загружаем текстуру
        const texture = tempGl.createTexture();
        tempGl.bindTexture(tempGl.TEXTURE_2D, texture);
        tempGl.texParameteri(tempGl.TEXTURE_2D, tempGl.TEXTURE_WRAP_S, tempGl.CLAMP_TO_EDGE);
        tempGl.texParameteri(tempGl.TEXTURE_2D, tempGl.TEXTURE_WRAP_T, tempGl.CLAMP_TO_EDGE);
        tempGl.texParameteri(tempGl.TEXTURE_2D, tempGl.TEXTURE_MIN_FILTER, tempGl.LINEAR);
        tempGl.texParameteri(tempGl.TEXTURE_2D, tempGl.TEXTURE_MAG_FILTER, tempGl.LINEAR);
        tempGl.texImage2D(tempGl.TEXTURE_2D, 0, tempGl.RGBA, tempGl.RGBA, tempGl.UNSIGNED_BYTE, this.loadedImage);

        // Рендерим
        tempGl.clearColor(0, 0, 0, 1);
        tempGl.clear(tempGl.COLOR_BUFFER_BIT);
        tempGl.uniform1f(thresholdLocation, this.threshold);
        tempGl.uniform1f(smoothingLocation, this.smoothing);
        tempGl.uniform2f(resolutionLocation, this.imageWidth, this.imageHeight);
        tempGl.uniform1f(scaleLocation, 1.0);
        tempGl.uniform2f(offsetLocation, 0.0, 0.0);
        tempGl.uniform1i(showOriginalLocation, false); // Всегда сохраняем обработанную версию
        tempGl.drawArrays(tempGl.TRIANGLES, 0, 6);

        // Сохраняем как PNG
        tempCanvas.toBlob((blob) => {
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'processed_image.png';
            a.click();
            URL.revokeObjectURL(url);
        });
    }

    createShaderForContext(gl, type, source) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            console.error('Shader compile error:', gl.getShaderInfoLog(shader));
            gl.deleteShader(shader);
            return null;
        }
        return shader;
    }
}

// Инициализация приложения
window.addEventListener('DOMContentLoaded', () => {
    new ImageShaderApp();
});
