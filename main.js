// Vertex shader
const vertexShaderSource = `
    attribute vec2 a_position;
    attribute vec2 a_texCoord;
    varying vec2 v_texCoord;

    void main() {
        gl_Position = vec4(a_position, 0.0, 1.0);
        v_texCoord = a_texCoord;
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
                            sum += texture2D(u_image, v_texCoord + offset);
                            count += 1.0;
                        }
                    }
                }

                color = sum / count;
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
                this.setupTexture(image);
                this.imageLoaded = true;
                this.startToggleAnimation();
                this.render();
            };

            image.src = e.target.result;
        };

        reader.readAsDataURL(file);
    }

    setupTexture(image) {
        // Устанавливаем размер canvas под изображение
        this.canvas.width = image.width;
        this.canvas.height = image.height;
        this.imageWidth = image.width;
        this.imageHeight = image.height;
        this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);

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
    }
}

// Инициализация приложения
window.addEventListener('DOMContentLoaded', () => {
    new ImageShaderApp();
});
